const BLOCKED_TERMS = [
  'fuck',
  'shit',
  'bitch',
  'asshole',
  'bastard',
  'dick',
  'pussy',
  'cunt',
  'whore',
  'slut',
  'nigger',
  'nigga',
  'faggot',
  'fag',
  'retard',
  'kike',
  'chink',
  'spic',
  'tranny',
  'rape',
  'nazi',
  'hitler',
  'porn',
  'cock',
  'penis',
  'vagina',
];

function normalizeForFilter(input) {
  return input
    .toLowerCase()
    .replace(/0/g, 'o')
    .replace(/1/g, 'i')
    .replace(/3/g, 'e')
    .replace(/4/g, 'a')
    .replace(/5/g, 's')
    .replace(/7/g, 't')
    .replace(/@/g, 'a')
    .replace(/\$/g, 's')
    .replace(/[^a-z]/g, '');
}

function validateNickname(rawName) {
  if (typeof rawName !== 'string') {
    return { valid: false, error: 'Please enter a valid nickname.' };
  }

  const trimmed = rawName.trim().replace(/\s+/g, ' ');
  if (trimmed.length < 2 || trimmed.length > 20) {
    return {
      valid: false,
      error: 'Nickname must be between 2 and 20 characters.',
    };
  }

  if (!/^[\p{L}\p{N}_\-. ]+$/u.test(trimmed)) {
    return {
      valid: false,
      error: 'Nickname can only contain letters, numbers, spaces, _, -, and .',
    };
  }

  const stripped = normalizeForFilter(trimmed);
  for (const term of BLOCKED_TERMS) {
    if (stripped.includes(term)) {
      return {
        valid: false,
        error: 'Please choose an appropriate nickname.',
      };
    }
  }

  return {
    valid: true,
    name: trimmed,
    normalized: trimmed.toLowerCase(),
  };
}

module.exports = {
  validateNickname,
};
