export type OrbState = 'offline' | 'standby' | 'listening' | 'thinking' | 'speaking';

export interface Turn {
  id: string;
  user: string;
  reply: string;
  done: boolean;
  receipt?: 'verified'|'unverified';
  cut?: boolean; // 说到一半被打断
}

export interface Exam {
  course: string;
  date: string;
  daysLeft: number;
}

export interface CourseStat {
  course: string;
  examDate?: string;
  daysLeft: number | null;
  questions?: number;
  papers?: number;
  attempts: number;
  ok?: number;
  weak?: number;
  accuracy: number;
  attention14d: number;
  lastPractice?: string;
}

export interface Focus {
  course: string;
  title: string;
}

export interface Insight {
  kind: string;
  course?: string;
  text: string;
}

export interface TaskItem {
  title: string;
  project?: string;
  due?: string;
  status?: string;
}

interface CardBase {
  date?: string;
  builtAt?: string;
  title?: string;
}

export interface TodayCard extends CardBase {
  type: 'today';
  exams: Exam[];
  focus: Focus | null;
  insights: Insight[];
  courses: CourseStat[];
  awaitingApproval?: { title: string } | null;
  followups?: Followup[];
}

export interface StudyCard extends CardBase {
  type: 'study';
  courses: CourseStat[];
  weakTopics: { course: string; title: string; result: string; at: string }[];
  focus: Focus | null;
  syncedAt?: string | null;
}

export interface DeadlinesCard extends CardBase {
  type: 'deadlines';
  exams: Exam[];
  upcoming: TaskItem[];
  overdue: TaskItem[];
  overdueCount: number;
  followups?: Followup[];
  lastChecked?: string | null;
  staleDays?: number | null;
}

export interface AttentionCard extends CardBase {
  type: 'attention';
  windowDays: number;
  byProject: { project: string; n: number }[];
  days: { date: string; n: number }[];
  total: number;
  latest?: string;
  note?: string;
}

export interface Followup {
  id: string;
  kind: 'ask' | 'owed' | 'event' | 'promise';
  person: string;
  source: string;
  what: string;
  due: number | null;
  allDay: boolean;
  quote?: string;
}

export interface ChatDigest {
  helper?: boolean;
  source: string;
  name: string;
  kind: 'person' | 'group' | 'official';
  n: number;
  lastAt: number;
  items: { at: number; sender: string; text: string; mentioned?: boolean; direction?: string }[];
}

export interface MessagesCard extends CardBase {
  type: 'messages';
  scope?: 'wechat_history'|'wechat_matches'|'wechat_notifications'|'mail'|'inbox';
  rooms?: number;
  sent?: number;
  received?: number;
  label: string;
  people: number;
  groups: number;
  total: number;
  note?: string;
  chats: ChatDigest[];
  followups?: Followup[];
}

interface SourceState {
  ok: boolean;
  state: string;
  error?: string;
}

export interface BoardCard extends CardBase {
  type: 'board';
  initialTab?: 'daily';
  analyticsFocus?: AtlasFocus | {view:'wiki';page?:string};
  now: number;
  today: Omit<TodayCard, 'type'>;
  study: Omit<StudyCard, 'type'>;
  deadlines: Omit<DeadlinesCard, 'type'>;
  attention: Omit<AttentionCard, 'type'>;
  followups: Followup[];
  messages: MessagesCard | null;
  sources: { sources: { notifications: SourceState | null; mail: SourceState | null }; since: number | null; mode: string } | null;
  library: {
    error?: string;
    accounts?: { account:string; total:number; latest:number; unreadable:number; note:string }[];
    files?: number;
    chunks?: number;
    waitingOcr?: number;
    generatedAt?: string;
    vectorPct?: number | null;
    vectorChunks?: number | null;
    vectorDocs?: number | null;
    vectorTotal?: number | null;
    lastSync?: string | null;
    syncing?: boolean;
  } | null;
}

interface Artifact {
  path: string;
  type: 'image' | 'pdf' | 'html' | 'file';
  previewable: boolean;
  openable: boolean;
}

export interface Job {
  id: string;
  title: string;
  who: string;
  state: 'queued' | 'running' | 'awaiting_approval' | 'completed' | 'failed' | 'cancelled';
  doing: string;
  startedAt: number;
  ms: number | null;
  spoken: string;
  detail: string;
  note: string;
  error: string;
  primaryArtifact?: Artifact | null;
  changed: { path: string; how: string; artifact?: Artifact; index?: number }[];
  asks: string[];
}

export interface JobsCard extends CardBase {
  type: 'task';
  jobs: Job[];
  archived?: Job[];
}

export interface OtherCard extends CardBase {
  type: string;
  text?: string;
  summary?: string;
  [k: string]: unknown;
}

export type DataCard = TodayCard | StudyCard | DeadlinesCard | AttentionCard | MessagesCard;
export type Card = DataCard | JobsCard | OtherCard;
export const DATA_CARD_TYPES = ['today', 'study', 'deadlines', 'attention', 'messages'] as const;
export type DataCardType = (typeof DATA_CARD_TYPES)[number];

export interface BrainStatus {
  direct: boolean;
  model: string;
  channel: string;
  directError?: string | null;
}

export interface VoiceInfo {
  id: string;
  label: string;
  group: string;
  description?: string;
  medianF0?: number;
}

export interface RtSettings {
  /** 闭嘴：只出字不出声，照样听 */
  quiet?: boolean;
  idleSec: number;
  bargeIn: 'auto' | 'on' | 'off';
  addressMode?: 'auto' | 'called';
  speechMode?: 'instant' | 'balanced' | 'natural';
  /** 来消息时念哪些：私聊和点名我的 / 群消息也念 / 都不念 */
  msgVoice?: 'people' | 'all' | 'off';
  /** 思考强度：快而短 / 均衡 / 换强模型答得更详细 */
  thinkLevel?: 'fast' | 'balanced' | 'deep';
}

export interface TurnMetrics {
  at?: string;
  source?: string;
  speechEndToCommitMs?: number | null;
  commitToFirstSentenceMs?: number | null;
  llmFirstTokenMs?: number | null;
  ttsFirstAudioMs?: number | null;
  speechEndToFirstAudioMs?: number | null;
  heldPhrase?: string | null;
  preparedLine?:boolean;
  speechEndToContentPacketMs?:number | null;
  speculative?: boolean;
  interrupted?: boolean;
}

export interface AtlasHit { course: string; topic: string; file: string; position?: number; used?: boolean }
export interface AtlasFocus {
  view: 'overview' | 'course' | 'filter' | 'recent' | 'topic';
  course?: string;
  topic?: string;
  file?: string;
  position?: number;
  term?: string;
  kind?: string;
}
export interface AtlasNode {
  localFile?: boolean;
  position?: number;
  id: string;
  type: 'course' | 'topic' | 'file';
  name: string;
  chunks: number;
  updatedAt: number;
  count?: number;
  format?: string;
  parent?: string;
  course?: string;
}
export interface AtlasCourse {
  id: string;
  name: string;
  files: number;
  chunks: number;
  updatedAt: number;
  formats: Record<string,number>;
  topics: AtlasNode[];
  topicCount: number;
  study: {
    questions: number | null;
    done: number | null;
    attempts: number | null;
    accuracy: number | null;
    weakest: {name:string; accuracy:number; attempts:number} | null;
  } | null;
}
export interface AnalyticsSnapshot {
  stars: {id:string;name:string;topics:{id:string;name:string;points:[number,number,number?][]}[]}[];
  generatedAt: string;
  local: boolean;
  totals: {
    files: number;
    ftsChunks: number;
    embeddedFiles: number | null;
    vectorTotal: number | null;
    vectorChunks: number | null;
    vectorPct: number | null;
    missingCount: number;
    lastSyncAt: string | null;
  };
  sources: {
    key: string;
    name: string;
    indexed: number;
    missing: number;
    account?: string;
    total?: number;
    latest?: number;
    unreadable?: number;
    note?: string;
    issues?: {key:string;state:string}[];
  }[];
  courses: AtlasCourse[];
  missing: {reason:string;count:number}[];
  daily30: {date:string;n:number}[];
  added30: number;
  recentDays: number;
  recent: {name:string;n:number}[];
  arrivalCount: number;
  arrivals: AtlasHit[];
}
