/** A temporary refusal before the first usable reply. Only speech consumes an attempt. */
export function refusedSpeech(id: 'fish' | 'speechify' | 'cloudflare', status: number) {
  const posts: string[] = [];
  const fetch: typeof globalThis.fetch = async (url, init) => {
    if (init?.method !== 'POST') {
      if (String(url).includes('/v1/voices?')) return Response.json({ voices: [{ id: 'sam', locale: 'en-US' }] });
      if (String(url).includes('/models/search?')) return Response.json({ result: [{ name: '@cf/myshell-ai/melotts' }] });
      if (String(url).includes('self=true')) return Response.json({ items: [] });
      return Response.json({ data: [] });
    }
    const payload = JSON.parse(String(init.body));
    posts.push(payload.text ?? payload.input ?? payload.prompt);
    if (posts.length === 1) return new Response(null, { status, headers: { 'Retry-After': '1' } });
    if (id === 'speechify') return Response.json({ audio_data: 'YQ==', audio_format: 'mp3' });
    if (id === 'cloudflare') return Response.json({ result: { audio: 'YQ==' } });
    return new Response('data: {"audio_base64":"YQ=="}\n\n');
  };
  return { posts, fetch };
}
