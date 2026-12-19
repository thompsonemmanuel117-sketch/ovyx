import { assertAuthenticated } from '../../_lib/firebase.js';
import { readJson, json, errorResponse, requestId, sseResponse } from '../../_lib/http.js';
import { createJsonTextFieldDecoder } from '../../_lib/ai-streaming.js';
import { beginAIQuota, finalizeAIQuota, refundDailyPrompt } from '../../_lib/token-quota.js';
import { saveChatTurn, resolveConversationId } from '../../_lib/chat-history.js';
import { generateOvyxNativeAI } from '../../_lib/ovyx-native-ai.js';
import { withCloudflareAIOnly } from '../../_lib/cloudflare-routing.js';
import { callUserUniversalConnection, getActiveBrainConnectionId } from '../../_lib/universal-connections.js';
import { getAIIdentityDirective } from '../../_lib/ai-identity.js';

function normalizeMessages(payload) {
  if (Array.isArray(payload?.messages)) {
    return payload.messages
      .filter(item => item && (item.role === 'user' || item.role === 'assistant'))
      .slice(-12)
      .map(item => ({
        role: item.role,
        content: String(item.content || '').slice(0, 9000),
      }))
      .filter(item => item.content.trim());
  }
  const prompt = String(payload?.prompt || payload?.message || '').trim();
  return prompt ? [{ role: 'user', content: prompt.slice(0, 9000) }] : [];
}

export async function onRequestPost(context) {
  let reservation = null;
  let quotaInputText = '';
  let personalAIConnectionId = null;
  let personalAIConnectionActive = false;
  try {
    const user = assertAuthenticated(context.data?.user);
    const payload = await readJson(context.request, 180_000);
    const messages = normalizeMessages(payload);
    if (!messages.length) {
      return errorResponse('Please enter a message for OVYX AI.', 400, 'PROMPT_REQUIRED');
    }

    const requestPrompt = String(payload.prompt || payload.message || messages[messages.length - 1]?.content || '').trim();
    const conversationId = resolveConversationId(payload.conversationId);
    const id = requestId(context.request);
    const contextText = JSON.stringify(payload.context || {}).slice(0, 42_000);
    quotaInputText = messages.map(message => message.role.toUpperCase() + ': ' + message.content).join('\n\n') +
      (contextText ? '\n\nWORKSPACE CONTEXT:\n' + contextText : '');

    try {
      reservation = await beginAIQuota(context.env, user);
    } catch (quotaError) {
      if (quotaError?.code !== 'DAILY_RATION_EXHAUSTED') throw quotaError;
      personalAIConnectionId = await getActiveBrainConnectionId(context.env, user);
      if (!personalAIConnectionId) throw quotaError;
      personalAIConnectionActive = true;
    }
    if (payload.stream === true && !personalAIConnectionActive) {
      return sseResponse(async (send, signal) => {
        send('start', { mode: 'workspace-assistant', model: 'cloudflare-workers-ai' });
        const visibleTextDecoder = createJsonTextFieldDecoder('text');
        try {
          const globalIdentityDirective = await getAIIdentityDirective(context.env);
          const streamedResult = await generateOvyxNativeAI(withCloudflareAIOnly(context.env), {
            messages,
            prompt: requestPrompt,
            system: [String(payload.system || '').slice(0, 7000), globalIdentityDirective].filter(Boolean).join('\\n\\n').slice(0, 10500),
            context: payload.context || {
              project: payload.project || null,
              files: payload.files || null,
            },
            model: undefined,
            mode: payload.mode,
            authUser: user,
            stream: true,
            signal,
            onToken: token => {
              const visibleText = visibleTextDecoder.push(token);
              if (visibleText) send('token', { text: visibleText });
            },
          });
          const quota = await finalizeAIQuota(context.env, reservation, streamedResult.rawUsage, quotaInputText, streamedResult.text);
          reservation = null;
          let historySaved = false;
          try {
            await saveChatTurn({
              env: context.env,
              userId: user.sub,
              conversationId,
              messages,
              result: { ...streamedResult, requestedProvider: streamedResult.provider || 'ovyx-native' },
              requestId: id,
              requestedProvider: streamedResult.provider || 'ovyx-native',
            });
            historySaved = true;
          } catch (historyError) {
            console.error('[OVYX NATIVE AI CHAT HISTORY]', historyError?.message || historyError);
          }
          send('complete', {
            ok: true,
            text: streamedResult.text,
            message: streamedResult.text,
            answer: streamedResult.text,
            actions: streamedResult.actions,
            plan: Array.isArray(streamedResult.plan) ? streamedResult.plan : [],
            provider: streamedResult.provider || 'ovyx-native',
            routedProvider: streamedResult.routedProvider || 'cloudflare-workers-ai',
            personalConnectionUsed: false,
            model: streamedResult.model,
            mode: streamedResult.mode || 'balanced',
            usage: streamedResult.rawUsage,
            quota,
            conversationId,
            native: true,
            externalApiKeysRequired: false,
            history: { saved: historySaved },
          });
        } catch (streamError) {
          if (reservation) {
            if (streamError?.partialUsage) {
              await finalizeAIQuota(context.env, reservation, streamError.partialUsage, quotaInputText, streamError.quotaOutputText || '')
                .catch(error => console.error('[OVYX NATIVE AI PARTIAL USAGE]', error?.message || error));
            } else {
              await refundDailyPrompt(context.env, reservation).catch(error => console.error('[OVYX NATIVE AI QUOTA REFUND]', error?.message || error));
            }
            reservation = null;
          }
          throw streamError;
        }
      });
    }

    let result;
    try {
      const globalIdentityDirective = await getAIIdentityDirective(context.env);
      result = await generateOvyxNativeAI(withCloudflareAIOnly(context.env), {
        messages,
        prompt: requestPrompt,
        system: [String(payload.system || '').slice(0, 7000), globalIdentityDirective].filter(Boolean).join('\n\n').slice(0, 10500),
        context: payload.context || {
          project: payload.project || null,
          files: payload.files || null,
        },
        model: undefined,
        mode: payload.mode,
        authUser: user,
        cloudflareInference: personalAIConnectionActive ? async (_secureEnv, inferenceOptions = {}) => {
          const sourceMessages = Array.isArray(inferenceOptions.messages) ? inferenceOptions.messages : [];
          const systemText = sourceMessages.filter(item => item?.role === 'system').map(item => String(item.content || '')).join('\n\n');
          const chatMessages = sourceMessages.filter(item => item && (item.role === 'user' || item.role === 'assistant'));
          const personal = await callUserUniversalConnection(context.env, { authUser: user, connectionId: personalAIConnectionId, messages: chatMessages, system: systemText, maxTokens: inferenceOptions.maxTokens });
          return { text: personal.text, result: { usage: personal.rawUsage } };
        } : undefined,
      });
    } catch (aiError) {
      if (personalAIConnectionActive) {
        reservation = null;
      } else if (aiError?.partialUsage) {
        await finalizeAIQuota(
          context.env,
          reservation,
          aiError.partialUsage,
          quotaInputText,
          aiError.quotaOutputText || ''
        ).catch(error => console.error('[OVYX NATIVE AI PARTIAL USAGE]', error?.message || error));
      } else {
        await refundDailyPrompt(context.env, reservation).catch(error => {
          console.error('[OVYX NATIVE AI QUOTA REFUND]', error?.message || error);
        });
      }
      reservation = null;
      throw aiError;
    }

    if (personalAIConnectionActive) {
      result.provider = 'personal-connection';
      result.routedProvider = 'personal-connection';
      result.personalConnectionUsed = true;
    }
    const quota = personalAIConnectionActive
      ? { mode: 'personal-provider', chargedToOVYX: false, provider: 'personal-connection' }
      : await finalizeAIQuota(context.env, reservation, result.rawUsage, quotaInputText, result.text);
    reservation = null;

    let historySaved = false;
    try {
      await saveChatTurn({
        env: context.env,
        userId: user.sub,
        conversationId,
        messages,
        result: {
          ...result,
          requestedProvider: result.provider || 'ovyx-native',
        },
        requestId: id,
        requestedProvider: result.provider || 'ovyx-native',
      });
      historySaved = true;
    } catch (historyError) {
      console.error('[OVYX NATIVE AI CHAT HISTORY]', historyError?.message || historyError);
    }

    return json({
      ok: true,
      text: result.text,
      message: result.text,
      answer: result.text,
      actions: result.actions,
      plan: Array.isArray(result.plan) ? result.plan : [],
      provider: result.provider || 'ovyx-native',
      routedProvider: result.routedProvider || 'cloudflare-workers-ai',
      personalConnectionUsed: result.personalConnectionUsed === true,
      model: result.model,
      mode: result.mode || 'balanced',
      usage: result.rawUsage,
      quota,
      conversationId,
      native: true,
      externalApiKeysRequired: result.personalConnectionUsed === true,
      history: { saved: historySaved },
    });
  } catch (error) {
    if (reservation) {
      await refundDailyPrompt(context.env, reservation).catch(() => {});
    }
    return errorResponse(
      error.message || 'OVYX AI could not complete this request.',
      error.status || 500,
      error.code || 'OVYX_NATIVE_AI_FAILED'
    );
  }
}

export async function onRequest(context) {
  if (context.request.method !== 'POST') {
    return errorResponse('Only POST is allowed.', 405, 'METHOD_NOT_ALLOWED');
  }
  return onRequestPost(context);
}
