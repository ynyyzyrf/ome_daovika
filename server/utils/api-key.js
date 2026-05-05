const crypto = require('crypto');

function isValidApiKey(apiKey) {
  const systemKey = process.env.EXTERNAL_API_KEY;
  if (!systemKey || !apiKey) return false;
  return apiKey.trim() === systemKey.trim();
}

function generateApiKey() {
  return crypto.randomBytes(32).toString('hex');
}

module.exports = { isValidApiKey, generateApiKey };
