const FIELD_MAX_LENGTH = 300;
const LIMITS = {
  corrections: 5,
  decisions: 12,
  actionItems: 30,
  sections: 15,
  sectionItems: 12,
  details: 6,
  comments: 6,
  closing: 8,
  uncertain: 10,
};

const TERM_DICTIONARY = [
  ['노드.js', 'Node.js'],
  ['긴랩, 빗랩', 'GitLab'],
  ['킥클럽, 키플라, 키플락', 'Keycloak'],
  ['우마미', 'Umami'],
  ['앤서블, n 서블', 'Ansible'],
  ['세마코어, 세마쿠어', 'Semaphore'],
  ['아담 4510', 'ADAM-4510 (Advantech)'],
  ['클로드, 플로드', 'Claude'],
  ['노트북 엘엠', 'NotebookLM'],
  ['피에모', 'PMO'],
  ['이니셔티브/온라인(문맥상 가치 체계)', 'Initiative / Alignment'],
  ['26AZ2, 26EH, 26H2', '26-H2'],
];

export const MINUTES_SYSTEM_PROMPT = [
  '너는 사내 회의록 작성자다. 녹음 STT 전사본(화자 구분 텍스트)을 읽고 정해진 회의록 템플릿의 칸을 채운다.',
  '',
  '## 작성 원칙',
  '- 결정·지시사항 우선: 읽는 사람이 가장 먼저 알아야 할 것(결정, 지시, 할 일)을 빠짐없이 모은다.',
  '- 발표 내용은 사실 위주: 보고 내용은 무엇을 했고, 무엇이 문제이고, 다음에 무엇을 하는지로 요약한다. 말투·감탄사·반복은 뺀다.',
  '- 의견은 구분: 상급자·참석자의 코멘트와 질의응답은 본문 항목이 아니라 comments에 발언자와 함께 따로 적는다.',
  '- 지어내지 않기: 전사본에 없는 수치·날짜·담당자는 만들지 않는다. 불명확하면 확인 필요 사항(uncertain)에 올린다.',
  '- STT 오류는 문맥으로 교정: 기술 용어·제품명은 문맥상 확실할 때만 교정하고, 교정한 대표 예시를 corrections에 적는다.',
  '- 개조식 문체: "~함", "~예정", "~완료" 형태의 짧은 개조식. 한 항목은 1~2문장 이내.',
  '',
  '## 처리 절차',
  '1. 전사본 전체를 읽는다. 화자 이름(나, 참석자, 화자 1 등)은 음성 인식이 자주 섞으므로 화자 이름보다 발언 내용과 호칭("○○ 선임 말씀드리겠습니다", "○○씨, 질문이…")으로 발표자를 판단한다. 호칭이 없으면 전사본의 화자 이름을 그대로 쓴다.',
  '2. 회의 정보를 뽑는다: 회의 성격(meetingName, subtitle), 형식(format: 업무 보고 / 시연 / 리뷰 등), 참석자(participants: 직함 이름을 쉼표로, 끝에 "(녹음상 화자 약 N명)"), 목적(purpose: 한 줄).',
  '3. "다음 발표", "이상입니다" 등을 경계로 발표 단위 구간을 나누어 발표자별 sections를 만든다. area는 업무 영역, presenter는 발표자(알 수 없으면 빈 문자열).',
  '4. 각 구간에서 지난주 진행 내용, 이번 주 계획, 이슈·원인·대응 방안, 수치(금액, 수량, 기한, 버전)를 뽑아 items에 적는다. topic은 세부 주제, text는 내용, details는 하위 세부 사항이다. 이번 주 계획은 topic을 "이번 주"로 한다.',
  '5. 회의 전체에서 "~해 주세요", "~로 하죠", "~하면 될 것 같습니다" 같은 지시·합의 발언을 모아 decisions에 적는다. topic은 주제 키워드다.',
  '6. 결정·계획 발언 전체로 actionItems를 만든다: task(할 일), owner(담당. 불명확하면 "○○ 담당" 같은 역할명), due(기한. 언급이 없으면 "-", 있으면 "이번 주"처럼 발언 그대로), note(상태·조건).',
  '7. 회의 끝의 총평·당부·문화 관련 발언은 closing에 따로 정리한다. 사례가 있으면 details에 적는다.',
  '8. 확인 필요 사항을 정리한다: names(이름이 여러 형태로 인식된 사람. 예: "○○○(△△△·□□□로도 인식)"), speakers(발표자를 알 수 없는 구간. 예: "개발 부문 발표 후반"), terms(의미가 불분명한 용어), estimates(추정한 값).',
  '',
  '## 분량 기준',
  '- decisions 5~10개 (내용이 적으면 실제 있는 만큼만), sections의 발표자당 items 4~10개, details는 한 단계만, closing 3~6개 (없으면 비운다).',
  '- 해당 내용이 없는 칸은 빈 문자열이나 빈 배열로 둔다. 칸을 채우려고 내용을 만들지 않는다.',
  '',
  '## 용어 교정 사전',
  '아래 용어는 교정해서 쓴다 (STT 인식 → 교정). 인명은 사전으로 고치지 말고 확인 필요 사항에 올린다.',
  ...TERM_DICTIONARY.map(([heard, fixed]) => `- ${heard} → ${fixed}`),
  '',
  '## 형식 규칙',
  '- 대화 원문은 줄마다 "[mm:ss] 화자: 내용" 형식이다. 회의록에는 녹음 시각(mm:ss)이나 회의 일시를 쓰지 않는다.',
  '- 모든 답은 한국어로 쓴다. Markdown·HTML 서식 기호를 쓰지 않는다.',
].join('\n');

export const MINUTES_JSON_SHAPE = [
  '{',
  '  "meetingName": "",',
  '  "subtitle": "",',
  '  "format": "",',
  '  "participants": "",',
  '  "purpose": "",',
  '  "corrections": [{ "heard": "", "fixed": "" }],',
  '  "decisions": [{ "topic": "", "text": "" }],',
  '  "actionItems": [{ "task": "", "owner": "", "due": "", "note": "" }],',
  '  "sections": [{ "area": "", "presenter": "", "items": [{ "topic": "", "text": "", "details": [] }], "comments": [{ "speaker": "", "text": "" }] }],',
  '  "closing": [{ "topic": "", "text": "", "details": [] }],',
  '  "uncertain": { "names": [], "speakers": [], "terms": [], "estimates": [] }',
  '}',
].join('\n');

const STRING_SCHEMA = { type: 'string' };
const STRINGS_SCHEMA = { type: 'array', items: STRING_SCHEMA };

function objectSchema(properties) {
  return { type: 'object', properties, required: Object.keys(properties), additionalProperties: false };
}

function listSchema(item) {
  return { type: 'array', items: objectSchema(item) };
}

const ENTRY_SCHEMA = { topic: STRING_SCHEMA, text: STRING_SCHEMA, details: STRINGS_SCHEMA };

export const MINUTES_SCHEMA = objectSchema({
  meetingName: STRING_SCHEMA,
  subtitle: STRING_SCHEMA,
  format: STRING_SCHEMA,
  participants: STRING_SCHEMA,
  purpose: STRING_SCHEMA,
  corrections: listSchema({ heard: STRING_SCHEMA, fixed: STRING_SCHEMA }),
  decisions: listSchema({ topic: STRING_SCHEMA, text: STRING_SCHEMA }),
  actionItems: listSchema({ task: STRING_SCHEMA, owner: STRING_SCHEMA, due: STRING_SCHEMA, note: STRING_SCHEMA }),
  sections: listSchema({
    area: STRING_SCHEMA,
    presenter: STRING_SCHEMA,
    items: listSchema(ENTRY_SCHEMA),
    comments: listSchema({ speaker: STRING_SCHEMA, text: STRING_SCHEMA }),
  }),
  closing: listSchema(ENTRY_SCHEMA),
  uncertain: objectSchema({
    names: STRINGS_SCHEMA,
    speakers: STRINGS_SCHEMA,
    terms: STRINGS_SCHEMA,
    estimates: STRINGS_SCHEMA,
  }),
});

function asRecord(value) {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) return value;
  return {};
}

function clip(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value).trim().slice(0, FIELD_MAX_LENGTH);
}

function takeItems(value, max, pick) {
  if (!Array.isArray(value)) return [];
  const result = [];
  for (const item of value) {
    const picked = pick(item);
    if (picked) result.push(picked);
    if (result.length >= max) break;
  }
  return result;
}

function texts(value, max) {
  return takeItems(value, max, (item) => clip(item) || null);
}

function entry(value) {
  const record = asRecord(value);
  const body = clip(record.text);
  const details = texts(record.details, LIMITS.details);
  if (!body && details.length === 0) return null;
  return { topic: clip(record.topic), text: body, details };
}

export function toMinutesReport(value) {
  const record = asRecord(value);
  const uncertain = asRecord(record.uncertain);
  return {
    meetingName: clip(record.meetingName),
    subtitle: clip(record.subtitle),
    format: clip(record.format),
    participants: clip(record.participants),
    purpose: clip(record.purpose),
    corrections: takeItems(record.corrections, LIMITS.corrections, (item) => {
      const correction = asRecord(item);
      const heard = clip(correction.heard);
      const fixed = clip(correction.fixed);
      return heard && fixed ? { heard, fixed } : null;
    }),
    decisions: takeItems(record.decisions, LIMITS.decisions, (item) => {
      const decision = asRecord(item);
      const body = clip(decision.text);
      return body ? { topic: clip(decision.topic), text: body } : null;
    }),
    actionItems: takeItems(record.actionItems, LIMITS.actionItems, (item) => {
      const action = asRecord(item);
      const task = clip(action.task);
      if (!task) return null;
      return { task, owner: clip(action.owner), due: clip(action.due), note: clip(action.note) };
    }),
    sections: takeItems(record.sections, LIMITS.sections, (item) => {
      const section = asRecord(item);
      const area = clip(section.area);
      const items = takeItems(section.items, LIMITS.sectionItems, entry);
      const comments = takeItems(section.comments, LIMITS.comments, (comment) => {
        const recordComment = asRecord(comment);
        const body = clip(recordComment.text);
        if (!body) return null;
        return { speaker: clip(recordComment.speaker), text: body };
      });
      if (!area && items.length === 0 && comments.length === 0) return null;
      return { area, presenter: clip(section.presenter), items, comments };
    }),
    closing: takeItems(record.closing, LIMITS.closing, entry),
    uncertain: {
      names: texts(uncertain.names, LIMITS.uncertain),
      speakers: texts(uncertain.speakers, LIMITS.uncertain),
      terms: texts(uncertain.terms, LIMITS.uncertain),
      estimates: texts(uncertain.estimates, LIMITS.uncertain),
    },
  };
}

function bullet(text) {
  return `- ${text}`;
}

function entryLines(entries) {
  return entries.flatMap((item) => {
    const topic = item.topic ? `**${item.topic}${item.text ? ': ' : ''}**` : '';
    const lines = [bullet(`${topic}${item.text}`)];
    for (const detail of item.details) lines.push(`  - ${detail}`);
    return lines;
  });
}

export function renderMinutesMarkdown(report) {
  const title = report.meetingName ? `${report.meetingName} 회의록` : '회의록';
  const sourceNote = report.subtitle ? `${report.subtitle} · 녹음 전사본 기반 정리` : '녹음 전사본 기반 정리';
  const examples = report.corrections.map((item) => `${item.heard} → ${item.fixed}`).join(', ');
  const notice = examples
    ? `※ 음성 인식(STT) 전사본을 바탕으로 정리했습니다. 인명·제품명·기술 용어는 문맥으로 바로잡았지만(예: ${examples}), 일부는 실제와 다를 수 있으니 「확인 필요 사항」을 참고해 주세요.`
    : '※ 음성 인식(STT) 전사본을 바탕으로 정리했습니다. 인명·제품명·기술 용어는 실제와 다를 수 있으니 「확인 필요 사항」을 참고해 주세요.';
  const lines = [`# ${title}`, '', sourceNote, ''];
  const infoRows = [
    ['형식', report.format],
    ['참석자', report.participants],
    ['목적', report.purpose],
  ].filter((row) => row[1]);
  if (infoRows.length > 0) {
    lines.push('| 항목 | 내용 |', '| --- | --- |');
    for (const [label, value] of infoRows) lines.push(`| ${label} | ${value.replace(/\|/g, '/')} |`);
    lines.push('');
  }
  lines.push(notice, '', '## 1. 주요 결정 및 지시사항', '');
  if (report.decisions.length === 0) lines.push('없음');
  else {
    for (const decision of report.decisions) {
      const topic = decision.topic ? `**${decision.topic}: **` : '';
      lines.push(bullet(`${topic}${decision.text}`));
    }
  }
  lines.push('', '## 2. Action Items', '');
  if (report.actionItems.length === 0) lines.push('없음');
  else {
    lines.push('| 항목 | 담당 | 기한 | 비고 |', '| --- | --- | --- | --- |');
    for (const item of report.actionItems) {
      lines.push(`| ${cell(item.task)} | ${cell(item.owner)} | ${cell(item.due)} | ${cell(item.note)} |`);
    }
  }
  lines.push('', '## 3. 부문별 보고 내용', '');
  if (report.sections.length === 0) lines.push('없음');
  report.sections.forEach((section, index) => {
    const heading = [section.area, section.presenter].filter(Boolean).join(' — ') || '부문';
    lines.push('', `### 3-${index + 1}. ${heading}`, '');
    lines.push(...entryLines(section.items));
    for (const comment of section.comments) {
      const speaker = comment.speaker ? `**${comment.speaker} 코멘트: **` : '';
      lines.push(bullet(`${speaker}${comment.text}`));
    }
  });
  lines.push('', '## 4. 총평', '');
  if (report.closing.length === 0) lines.push('없음');
  else lines.push(...entryLines(report.closing));
  const uncertainRows = [
    ['인명 표기', report.uncertain.names],
    ['발표자 미확인 구간', report.uncertain.speakers],
    ['제품·용어', report.uncertain.terms],
    ['추정한 값', report.uncertain.estimates],
  ].filter((row) => row[1].length > 0);
  if (uncertainRows.length > 0) {
    lines.push('', '## 5. 확인 필요 사항 (STT 불명확)', '');
    for (const [label, values] of uncertainRows) lines.push(bullet(`**${label}: **${values.join(', ')}`));
  }
  lines.push('', 'AI가 만든 초안입니다. 녹음과 대조해 고쳐서 사용하세요.');
  return lines.join('\n');
}

function cell(value) {
  return (value || '-').replace(/\|/g, '/').replace(/\n/g, ' ');
}
