export async function createPairingCode() {
  const response = await fetch('/api/v1/companion/pairing', {method: 'POST'});
  const data = await response.json().catch(() => null) as {code?: string; expiresAt?: number; message?: string} | null;
  if (!response.ok || !data?.code) throw new Error(data?.message ?? 'Could not create a code. Try again.');
  return {code: data.code, expiresAt: data.expiresAt ?? Date.now()};
}
export const formatCode = (code: string) => `${code.slice(0, 5)}-${code.slice(5)}`;
