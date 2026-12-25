/** The only script addresses this page may load by name. Everything else is blocked by Trusted Types. */
const ALLOWED = ['/sw.js', '/vision/vision_wasm_internal.js'];

interface Policy {
  createScriptURL(s: string): string;
}
const tt = (window as { trustedTypes?: { createPolicy(n: string, p: Policy): Policy } }).trustedTypes;
const policy = tt?.createPolicy('haven', {
  createScriptURL: (s) => {
    if (!ALLOWED.includes(s)) throw new TypeError('blocked');
    return s;
  },
});
export const scriptUrl = (s: string) => (policy ? policy.createScriptURL(s) : s);
