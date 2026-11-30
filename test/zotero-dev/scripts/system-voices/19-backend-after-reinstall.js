// Issue #275's process-launch race is unit-only. This live check runs after
// an in-place zotero_plugin_install of the same XPI and proves the fresh
// macOS System backend lists a local voice and synthesizes once.
(async () => {
  const out = { step: 'system-voices-275-post-reinstall', ok: false };
  try {
    const before = JSON.parse(await Zotero.ZoteroTTS.diagnostics.systemProvider());
    const voice = before.voices?.[0] ?? null;
    if (!voice?.id) throw new Error('System voices returned no selectable voice after reinstall');
    const after = JSON.parse(await Zotero.ZoteroTTS.diagnostics.systemProvider(voice.id));
    out.platform = before.platform;
    out.enabled = before.enabled;
    out.unsupported = before.unsupported;
    out.voiceCount = before.voices?.length ?? 0;
    out.firstVoiceID = voice.id;
    out.backendAfterList = before.backendAfter ?? before.backend ?? null;
    out.synthesis = after.synthesis ? {
      bytes: after.synthesis.bytes,
      type: after.synthesis.type,
      ms: after.synthesis.ms,
      words: after.synthesis.words,
      note: after.synthesis.note,
    } : null;
    out.synthesisError = after.synthesisError ? String(after.synthesisError).replace(/https?:\/\/[^\s"']+/g, '<url>') : null;
    out.backendAfterSynthesis = after.backendAfter ?? null;
    out.ok = out.platform === 'mac' && out.enabled === true && out.unsupported === null
      && out.voiceCount > 0 && out.synthesis?.bytes > 0 && /^audio\//.test(out.synthesis.type ?? '')
      && !out.synthesisError;
  } catch (error) {
    out.error = String(error?.message ?? error).replace(/https?:\/\/[^\s"']+/g, '<url>');
  }
  return JSON.stringify(out);
})()
