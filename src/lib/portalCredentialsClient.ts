// Creating a login for a client who already has one replaces their password, so ask first.
export async function requestPortalCredentials(leadId: number | string) {
  const post = (reissue: boolean) => fetch(`/api/admin/clients/${leadId}/credentials`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reissue }),
  });
  let res = await post(false);
  if (res.status === 409 && window.confirm('This client already has a portal login. Issue a new temporary password? The old one will stop working.')) {
    res = await post(true);
  }
  return { ok: res.ok, json: await res.json() };
}
