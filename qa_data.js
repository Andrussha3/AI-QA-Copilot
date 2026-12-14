// Zero-dependency QA test data generator, boundary/negative payloads, and CSV export

function randInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function pick(arr) {
  return arr[randInt(0, arr.length - 1)];
}

function generateUuidV4() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

// Valid 10-digit Russian INN with official weighted checksum
export function generateValidRuInn10() {
  const weights = [2, 4, 10, 3, 5, 9, 4, 6, 8];
  const digits = [7, 7]; // Moscow region prefix
  for (let i = 2; i < 9; i++) {
    digits.push(randInt(0, 9));
  }
  const sum = weights.reduce((acc, w, idx) => acc + w * digits[idx], 0);
  const checksum = (sum % 11) % 10;
  digits.push(checksum);
  return digits.join('');
}

function generateStrongPassword() {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const nums = '23456789';
  const sym = '!@#$%^&*';
  return (
    'Qa' +
    pick(upper) +
    pick(lower) +
    pick(sym) +
    randInt(100, 999) +
    pick(lower) +
    pick(upper) +
    pick(nums) +
    pick(sym)
  );
}

function generateFutureDateIso() {
  const d = new Date(Date.now() + randInt(7, 180) * 86400 * 1000);
  return d.toISOString().slice(0, 10);
}

export function generateRealisticTestData(lang = 'en') {
  const idNum = randInt(1000, 9999);
  const ruNames = [
    'Иван Петров',
    'Анна Смирнова',
    'Дмитрий Соколов',
    'Елена Кузнецова',
    'Алексей Морозов'
  ];
  const enNames = [
    'Alex Morgan',
    'Jordan Taylor',
    'Casey Rivera',
    'Sam Bennett',
    'Elena Carter'
  ];

  const phoneRu = `+7 (9${randInt(10, 99)}) ${randInt(100, 999)}-${randInt(10, 99)}-${randInt(10, 99)}`;
  const phoneIntl = `+1-555-${randInt(100, 999)}-${randInt(1000, 9999)}`;

  return [
    { id: 'email', labelKey: 'qa.data.email', value: `qa.user.${idNum}@example.test` },
    { id: 'name', labelKey: 'qa.data.fullName', value: lang === 'ru' ? pick(ruNames) : pick(enNames) },
    { id: 'phone', labelKey: 'qa.data.phone', value: lang === 'ru' ? phoneRu : phoneIntl },
    { id: 'password', labelKey: 'qa.data.password', value: generateStrongPassword() },
    { id: 'uuid', labelKey: 'qa.data.uuid', value: generateUuidV4() },
    { id: 'inn', labelKey: 'qa.data.inn', value: generateValidRuInn10() },
    { id: 'card', labelKey: 'qa.data.testCard', value: '4242 4242 4242 4242' },
    { id: 'date', labelKey: 'qa.data.futureDate', value: generateFutureDateIso() }
  ];
}

export const BOUNDARY_PAYLOADS = [
  { id: 'spaces', labelKey: 'qa.bound.spaces', value: '     ' },
  { id: 'len256', labelKey: 'qa.bound.len256', value: 'A'.repeat(256) },
  { id: 'len1024', labelKey: 'qa.bound.len1024', value: 'Q'.repeat(1024) },
  { id: 'special', labelKey: 'qa.bound.special', value: `!@#$%^&*()_+-=[]{}|;':",.<>/?~🔥🚀` },
  { id: 'unicode', labelKey: 'qa.bound.unicode', value: 'ТестTest_مرحبا_日本語_Łódź' },
  { id: 'negNum', labelKey: 'qa.bound.negNum', value: '-999999999999' },
  { id: 'zero', labelKey: 'qa.bound.zero', value: '0' },
  { id: 'hugeNum', labelKey: 'qa.bound.hugeNum', value: '99999999999999999999' }
];

export const SECURITY_PAYLOADS = [
  { id: 'xss_script', labelKey: 'qa.sec.xssScript', value: '<script>alert(1)</script>' },
  { id: 'xss_attr', labelKey: 'qa.sec.xssAttr', value: '"><img src=x onerror=alert(1)>' },
  { id: 'sqli_or', labelKey: 'qa.sec.sqliOr', value: `' OR '1'='1' --` },
  { id: 'path_trav', labelKey: 'qa.sec.pathTrav', value: '../../etc/passwd' },
  { id: 'ssti', labelKey: 'qa.sec.ssti', value: '{{7*7}}' }
];

// RFC 4180 CSV serialization with UTF-8 BOM for clean Excel / TestRail / Allure import
function escapeCsvCell(val) {
  const s = String(val ?? '').replace(/\r?\n/g, ' ');
  if (/[",;\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function tableToCsv(headers, rows) {
  const lines = [];
  if (Array.isArray(headers) && headers.length > 0) {
    lines.push(headers.map(escapeCsvCell).join(','));
  }
  for (const row of rows || []) {
    lines.push(row.map(escapeCsvCell).join(','));
  }
  return '\uFEFF' + lines.join('\r\n');
}

export function tableToMarkdown(headers, rows) {
  const sanitize = (cell) => String(cell ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
  const headerLine = `| ${headers.map(sanitize).join(' | ')} |`;
  const sepLine = `| ${headers.map(() => '---').join(' | ')} |`;
  const bodyLines = rows.map((r) => `| ${r.map(sanitize).join(' | ')} |`);
  return [headerLine, sepLine, ...bodyLines].join('\n');
}
