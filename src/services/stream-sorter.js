
const STATUS_PRIORITY = {
  LISTO: 0,
  'EN DESCARGA': 1,
  PENDIENTE: 2,
  'PRE-DESCARGAR': 3,
  ERROR: 4,
};

const UNCOMMON_LANGUAGES = [
  /\brussian\b/i,
  /\brus\b/i,
  /русский/i,
  /российский/i,

  /\bjapanese\b/i,
  /\bjpn\b/i,
  /日本語/i,
  /日本/i,

  /\bchinese\b/i,
  /\bmandarin\b/i,
  /\bchi\b/i,
  /中文/i,
  /中国语/i,

  /\bkorean\b/i,
  /\bkor\b/i,
  /한국어/i,

  /\bhindi\b/i,
  /\barabic\b/i,
  /العربية/i,
];

function getStatusPriority(stream) {
  const title = String(stream.title || '');
  const match = title.match(/^\[([^\]]+)\]/);

  if (!match) {
    return Number.MAX_SAFE_INTEGER;
  }

  const status = match[1].split(' - ')[0].trim();

  return STATUS_PRIORITY[status] ?? Number.MAX_SAFE_INTEGER;
}

function hasUncommonLanguage(stream) {
  const metadata = [
    stream.title,
    stream.name,
    stream.description,
    stream.behaviorHints?.filename,
  ]
    .filter(Boolean)
    .join(' ');

  return UNCOMMON_LANGUAGES.some(pattern =>
    pattern.test(metadata)
  );
}

function sortStreams(streams) {
  if (!Array.isArray(streams)) {
    return [];
  }

  return streams
    .map((stream, index) => ({
      stream,
      index,
      statusPriority: getStatusPriority(stream),
      languagePriority: hasUncommonLanguage(stream) ? 1 : 0,
    }))
    .sort((a, b) =>
      a.statusPriority - b.statusPriority ||
      a.languagePriority - b.languagePriority ||
      a.index - b.index
    )
    .map(item => item.stream);
}

module.exports = sortStreams;
