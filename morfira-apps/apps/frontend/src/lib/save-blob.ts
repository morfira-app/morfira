/**
 * Offers bytes as a file to save (invisible link with `download`). Also works in an
 * insecure context — an instance on the internal network without a certificate is the normal case (rule 30a).
 */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
