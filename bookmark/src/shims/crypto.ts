/** Identities and hashes are computed by the CATlas server. Readers only need stable placeholders here. */
export const sha256 = (value: string) => value;
export const computeMaterialHash = () => '';
export const deriveSourceEventId = (origin: string, courseCode: string, classId: string, kind: string) =>
  [origin.toLowerCase(), courseCode.toUpperCase(), classId.toUpperCase(), kind.toLowerCase()].map(part => part.trim()).join(':');
