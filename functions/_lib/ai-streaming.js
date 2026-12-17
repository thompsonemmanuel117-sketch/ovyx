/**
 * Incrementally decode the first JSON string property named "text".
 * Web Studio Ask responses use the structured JSON contract; emitting raw model
 * chunks would expose JSON syntax and escape sequences in the conversation UI.
 */
export function createJsonTextFieldDecoder() {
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
        const match = prefix.match(/^\s*\{\s*"text"\s*:\s*"/);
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
