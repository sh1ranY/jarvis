// 学期变化只影响名字和口语简称。明写的学科前缀与编号始终优先，未知的新课也能入库。
export const names=Object.freeze({
  CSCI201:'软件工程', CSCI207:'数据库', ENGR270:'信号与系统', ENGR281:'电子实践',
  ENGR203:'通信系统', ENGR211:'数字电子与微处理器', ENGR223:'控制系统',
});
export const isCode=s=>/^(?:CSCI|ENGR)[1-9]\d{2}$/.test(s);
export const explicitCode=/(?<![A-Za-z])(?:CSCI|ENGR)[\s_.-]*[1-9]\d{2}(?!\d)/gi;
export const cleanCode=s=>String(s).replace(/[\s_.-]/g,'').toUpperCase();
export function codes(text) {
  return [...new Set((String(text||'').normalize('NFKC').match(explicitCode)||[]).map(cleanCode))];
}
export function courseOf({path='',project='',title=''}={}) {
  // 先看最近一层带明确课号的所属目录。课件常会提及本门课的先修课。
  const parts=String(path).split('/');
  const filename=parts.pop();
  for (const part of [...parts.reverse(),filename,title,project]) {
    const found=codes(part);
    if (found.length) return found.length===1?found[0]:undefined;
  }
}
export function matchesCourse(row,project) {
  if (!isCode(project)) return true;
  const own=courseOf({path:row.path||row.source_path,project:row.project,title:row.title});
  return own===project;
}
