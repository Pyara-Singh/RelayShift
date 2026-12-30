async function verifyMembership(url, secret, roomId, userId, fetchImpl = fetch) {
  const response = await fetchImpl(`${url}/internal/membership/check`, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${secret}` },
    body: JSON.stringify({ roomId, userId }), signal: AbortSignal.timeout(5000)
  });
  if (!response.ok) throw new Error('Membership service unavailable');
  const result = await response.json();
  return result.allowed === true;
}
module.exports = { verifyMembership };
