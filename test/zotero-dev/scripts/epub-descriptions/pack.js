(async () => {
  const {state:s, params:p} = Zotero.ZoteroTTSRun;
  const Z = Zotero, D = Z.ZoteroTTS.diagnostics, w = Z.getMainWindow();
  const id = s.items[p.book], file = await Z.Items.get(id).getFilePathAsync();
  const cache = PathUtils.join(PathUtils.parent(file),".zotero-sdt-cache");
  const hash = async path => IOUtils.computeHexDigest(path,"sha256");
  const hashes = async () => Promise.all([hash(file),hash(cache)]);
  const before = await hashes();
  const disk = await IOUtils.read(cache);
  const module = w.require("resource://zotero/document-worker/structured-document-text.js");
  const unpack = async bytes => (await module.openStructuredDocumentTextPack(bytes,{
    inflate:part=>w.require("pako").inflateRaw(part)
  })).materialize();
  const native = await unpack(disk.buffer);
  const internal = Z.Reader._readers.find(r=>r.itemID===id)._internalReader;
  await internal._loadSDT();
  const summarize = doc => {
    const {metadata,content} = JSON.parse(JSON.stringify(doc));
    const text = b => b.text ?? b.content?.map(text).join("") ?? "";
    return [metadata.characterCount,content.map(text)];
  };
  const packs = [];
  for (let n=0;n<2;n++) {
    const pack = await Z.SDT.getPack(id);
    if (!pack.ok) throw Error(pack.reason);
    const bytes = new Uint8Array(pack.bytes);
    packs.push({summary:summarize(await unpack(pack.bytes)),
      identical:bytes.length===disk.length && disk.every((b,i)=>bytes[i]===b)});
  }
  const after = await hashes();
  return JSON.stringify({native:summarize(native),reader:summarize(internal._sdt.structure),packs,before,after,
    sourceMatches:before[0]===await hash(p.root+"/.tmp/zotero-dev/epub-descriptions/"+p.book+".epub")});
})()
