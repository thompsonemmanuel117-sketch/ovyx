/**
 * Incrementally decode a known, first-position JSON string field.
 * Only user-facing text fields are allowed; raw source/code fields are never
 * surfaced as visible tokens while structured responses are incomplete.
 */
export function createJsonTextFieldDecoder(fieldName = 'text') {
  const field = ['text', 'summary', 'message'].includes(String(fieldName)) ? String(fieldName) : 'text';
  const prefixPatterns = {
    text: /^\\s*\\{\\s*"text"\\s*:\\s*"/,
    summary: /^\\s*\\{\\s*"summary"\\s*:\\s*"/,
    message: /^\\s*\\{\\s*"message"\\s*:\\s*"/,
  };
  let prefix = '';
  let started = false;
  let complete = false;
  let escaped = false;
  let readingUnicode = false;
  let unicode = null;

  function decodeBody(input) {
    let output = '';
    for (const char of input) {
      if (complete) break;
      if (readingUnicode) {
        unicode += char;
        if (unicode.length === 4) {
          const code = Number.parseInt(unicode, 16);
          if (Number.isFinite(code)) output += String.fromCharCode(code);
          unicode = null;
          readingUnicode = false;
        }
        continue;
      }
      if (escaped) {
        escaped = false;
        if (char === 'u') {
          unicode = '';
          readingUnicode = true;
          continue;
        }
        const escapes = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
        if (Object.prototype.hasOwnProperty.call(escapes, char)) output += escapes[char];
        continue;
      }
      if (char === '\\') {
        escaped = true;
        continue;
      }
      if (char === '"') {
        complete = true;
        break;
      }
      output += char;
    }
    return output;
  }

  return {
    push(chunk) {
      if (complete || !chunk) return '';
      const value = String(chunk);
      if (!started) {
        prefix += value;
        const match = prefix.match(prefixPatterns[field]);
        if (!match) {
          if (prefix.length > 256) prefix = prefix.slice(-256);
          return '';
        }
        started = true;
        const body = prefix.slice(match[0].length);
        prefix = '';
        return decodeBody(body);
      }
      return decodeBody(value);
    },
    get complete() { return complete; },
  };
}
