// Certificates consume stored templates and embedded raster images only.
// No URL, filesystem path, SVG, redirect or DNS resolution reaches the renderer.
export function approvedCertificateImage(value: unknown): string | undefined {
  if (value == null || value === '') return undefined;
  if (typeof value !== 'string' || value.length > 3 * 1024 * 1024) throw new Error('Certificate image is too large');
  const match = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match) throw new Error('Certificate images must be embedded PNG or JPEG files');
  const bytes = atob(match[2]);
  const valid = match[1] === 'png'
    ? [137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => bytes.charCodeAt(index) === byte)
    : bytes.charCodeAt(0) === 255 && bytes.charCodeAt(1) === 216 && bytes.charCodeAt(2) === 255;
  if (!valid || bytes.length > 2 * 1024 * 1024) throw new Error('Invalid certificate image');
  return value;
}
export function approvedCertificateTemplate<T extends { bgImage?: string | null; elements?: unknown }>(template: T): T {
  approvedCertificateImage(template.bgImage);
  if (template.elements != null) {
    if (!Array.isArray(template.elements) || template.elements.length > 100) throw new Error('Invalid certificate elements');
    for (const el of template.elements) {
      if (!el || !['text', 'image', 'qrcode'].includes(el.type)) throw new Error('Invalid certificate element');
      if (!Number.isFinite(el.x) || !Number.isFinite(el.y) || Math.abs(el.x) > 1000 || Math.abs(el.y) > 1000) throw new Error('Invalid certificate position');
      if (el.type === 'image') approvedCertificateImage(el.content);
      else if (el.content != null && (typeof el.content !== 'string' || el.content.length > 4000)) throw new Error('Invalid certificate text');
    }
  }
  return template;
}
