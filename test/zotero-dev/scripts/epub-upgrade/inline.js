(async () => {
  const { state: s, params: p } = Zotero.ZoteroTTSRun,
    b = s.items[p.book],
    Z = Zotero;
  const file = await Z.Items.get(b.id).getFilePathAsync();
  const disk = await IOUtils.read(
    PathUtils.join(PathUtils.parent(file), ".zotero-sdt-cache"),
  );
  const pack = await Z.SDT.getPack(b.id);
  const bytes = new Uint8Array(pack.bytes);
  return JSON.stringify({
    ok: pack.ok,
    disk: disk.length,
    returned: bytes.length,
    equal: bytes.length === disk.length && disk.every((x, j) => bytes[j] === x),
    same: b.r._internalReader === b.i,
    active: b.m.active,
  });
})();
