export declare function checkTranslations(root: string): {
  pairs: Array<{ source: string; translated: string; missing: boolean; error?: string }>;
  orphans: string[];
};
