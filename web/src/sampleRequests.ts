// A finite demo vocabulary. These sample inputs select fixtures only.
export const samples = {
  messages:  { type:'messages',   prompt:'Show my messages',           zh:/^(?:消息|今天有几条消息|看看收件箱|谁找过我)$/ },
  history:   { type:'messages',   prompt:'Show my message history',    zh:/^(?:微信|查微信|微信收发|查微信我发了几条消息)$/ },
  sources:   { type:'references', prompt:'Find the buoy sources',      zh:/^(?:来源|资料来源|查找资料|查找浮标的资料)$/ },
  today:     { type:'today',      prompt:'What should I do today?',    zh:/^(?:今天|今天先做什么|今天先干什么)$/ },
  deadlines: { type:'deadlines',  prompt:'When are my deadlines?',     zh:/^(?:接下来|日程|考试倒计时|还有几天考试)$/ },
  study:     { type:'study',      prompt:'Show my study progress',     zh:/^(?:学习|学习进度|复习进度|看一下复习进度)$/ },
  attention: { type:'attention',  prompt:'Where did my time go?',      zh:/^(?:注意力|精力|最近在忙什么|这两周精力都花在哪了)$/ },
  jobs:      { type:'task',       prompt:'How are my jobs going?',     zh:/^(?:任务|任务进度|任务做完了吗)$/ },
  map:       { type:'board',      prompt:'Open the library map',       zh:/^(?:数据[板版]|星图|打开数据[板版]|打开星图|你把我的数据[板版]打开)$/ },
} as const;

type Sample = keyof typeof samples;
const trim=(s:string)=>s.trim().toLowerCase().replace(/[.!?。！？]$/u,'');
export function sampleFor(request:string): Sample | undefined {
  if (!request || request.length>100) return;
  const text=trim(request);
  const chinese=text.replace(/^(?:贾维斯|jarvis)[,，]?\s*/,'').replace(/[ ，,]/g,'');
  return (Object.keys(samples) as Sample[]).find(key=>
    text===key || text===trim(samples[key].prompt) || samples[key].zh.test(chinese));
}
