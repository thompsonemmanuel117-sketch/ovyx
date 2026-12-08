import { authenticateRequest } from '../../_lib/firebase.js';
import {
  deleteFirestoreDocumentTree,
  deleteStoragePrefix,
  listFirestoreDocuments,
} from '../../_lib/firebase-admin.js';
import { jsonResponse, requestId } from '../_lib/http.js';

const ROOT_EMAIL = 'ovyxsupportteam@gmail.com';
// Keep a safety margin inside Firebase's recent-sign-in window because cleanup and client confirmation take time.
const RECENT_AUTH_SECONDS = 4 * 60;

function uidOf(user) {
  return String(user?.sub || user?.uid || '').trim();
}

function isPrivileged(user) {
  const email = String(user?.email || '').trim().toLowerCase();
  return user?.admin === true ||
    user?.owner === true ||
    user?.role === 'admin' ||
    user?.role === 'owner' ||
    email === ROOT_EMAIL;
}

function assertFreshAuth(user) {
  const authTime = Number(user?.auth_time || 0);
  const now = Math.floor(Date.now() / 1000);

  if (!authTime || now - authTime > RECENT_AUTH_SECONDS) {
    throw Object.assign(
      new Error('For security, sign in again before deleting your account.'),
      { status: 403, code: 'REAUTH_REQUIRED' }
    );
  }
}

async function deleteUserBuildRecords(env, uid) {
  let pageToken = null;
  do {
    const page = await listFirestoreDocuments(env, 'mobile_builds', 1000, pageToken);
    pageToken = page.nextPageToken || null;

    for (const item of page.documents || []) {
      if (String(item.userId || '').trim() !== uid) continue;
      await deleteFirestoreDocumentTree(env, 'mobile_builds', String(item.id));
    }
  } while (pageToken);
}

export async function onRequestPost(context) {
  const id = requestId(context.request);

  try {
    const user =
      context.data?.user ||
      await authenticateRequest(context.request, context.env);

    if (!uidOf(user)) {
      return jsonResponse(
        { ok: false, error: 'Authentication required.', code: 'AUTH_REQUIRED' },
        401,
        { 'X-OVYX-Request-ID': id }
      );
    }

    if (isPrivileged(user)) {
      return jsonResponse(
        {
          ok: false,
          error: 'This account cannot be deleted through self-service. Contact support for assistance.',
          code: 'PRIVILEGED_ACCOUNT_DELETE_BLOCKED',
        },
        403,
        { 'X-OVYX-Request-ID': id }
      );
    }

    if (String(context.request.headers.get('X-OVYX-Account-Deletion') || '') !== 'CONFIRM') {
      return jsonResponse(
        { ok: false, error: 'Confirm account deletion to continue.', code: 'DELETE_CONFIRMATION_REQUIRED' },
        400,
        { 'X-OVYX-Request-ID': id }
      );
    }

    assertFreshAuth(user);

    const uid = uidOf(user);
    const email = String(user?.email || '').trim().toLowerCase();
    if (!email) {
      throw Object.assign(new Error('Please verify your account email before deleting your account.'), {
        status: 401,
        code: 'AUTH_IDENTITY_REQUIRED'
      });
    }

    // Delete the UID-keyed account tree, including project, conversation and
    // notification subcollections. Payment/audit records remain for reconciliation.
    await deleteFirestoreDocumentTree(context.env, 'users', uid);

    // Settings also stores Universal Connections and Brand Identity under
    // users/{email}, not users/{uid}. Delete that separate tree as well so a
    // deleted account cannot leave encrypted provider credentials, logos or brand rules behind.
    const emailTreeDeleted = await deleteFirestoreDocumentTree(context.env, 'users', email);

    // GitHub OAuth credentials are encrypted in this separate UID-keyed collection.
    // Do not report account deletion as complete if credential cleanup fails.
    try {
      await deleteFirestoreDocumentTree(context.env, 'github_connections', uid);
    } catch (error) {
      console.warn('[OVYX ACCOUNT DELETE] GitHub credential cleanup failed', {
        code: error?.code || 'UNKNOWN',
      });
      throw Object.assign(
        new Error('Connected GitHub credentials could not be removed. Please retry account deletion or contact support.'),
        { status: 503, code: 'ACCOUNT_GITHUB_CLEANUP_FAILED' }
      );
    }

    // Remove server-side mobile build payloads belonging to this account.
    try {
      await deleteUserBuildRecords(context.env, uid);
    } catch (error) {
      console.warn('[OVYX ACCOUNT DELETE] mobile build cleanup failed', error);
      throw Object.assign(new Error('Some saved app data could not be removed. Please contact support before trying again.'), {
        status: 503,
        code: 'ACCOUNT_BUILD_CLEANUP_FAILED',
      });
    }

    // Remove Firebase Storage objects using the user's OVYX namespace.
    await deleteStoragePrefix(context.env, `users/${uid}/`);
    // Profile avatars are stored in their own namespace by the Settings profile editor.
    await deleteStoragePrefix(context.env, `profile/${uid}/`);

    return jsonResponse(
      {
        ok: true,
        uid,
        deleted: true,
        firestore: 'deleted',
        emailScopedSettings: 'deleted',
        emailScopedDocumentsDeleted: emailTreeDeleted,
        storage: 'deleted',
        requiresClientAuthDeletion: true,
        nextStep: 'Call currentUser.delete() on the Firebase client, then signOut and clear local session state.',
      },
      200,
      {
        'X-OVYX-Request-ID': id,
        'Cache-Control': 'no-store, max-age=0',
      }
    );
  } catch (error) {
    console.error('[OVYX ACCOUNT DELETE]', id, error);
    return jsonResponse(
      {
        ok: false,
        error: error?.message || 'Your account could not be deleted. Please try again.',
        code: error?.code || 'ACCOUNT_DELETE_FAILED',
      },
      error?.status || 500,
      { 'X-OVYX-Request-ID': id, 'Cache-Control': 'no-store, max-age=0' }
    );
  }
}

export async function onRequest(context) {
  if (context.request.method === 'POST') return onRequestPost(context);
  return jsonResponse(
    { ok: false, error: 'POST is required.', code: 'METHOD_NOT_ALLOWED' },
    405,
    { 'X-OVYX-Request-ID': requestId(context.request) }
  );
}
