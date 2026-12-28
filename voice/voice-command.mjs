/**
 * 用嘴换声音：“换个声音”“换成管家三号”“听听女声一号”“下一个”。
 * 只认声音目录（data/voices/catalog.json）里真有的声音；听不出要换哪个就返回 null，按普通对话处理。
 */
const GROUPS = [
  ['沉稳管家', /管家/],
  ['温暖学长', /学长|男生/],
  ['知性女声', /女[声生]|学姐/],
];
const NUM = { 一: 1, 二: 2, 两: 2, 三: 3, 1: 1, 2: 2, 3: 3 };
const VERB = /(换|切|改成|改用|试试|试一下|听听|听一下|听遍|来个|来一个|用回)/;
const NEXT = /^(继续|下一个|再来一个|再换一个|再换|换一个|下一个声音)$/;

const numberOf = (label) => Number(String(label).match(/(\d+)\s*$/)?.[1] || 0);

/**
 * @param {string} text 你说的话
 * @param {{voices: Array<{id:string,label:string,group:string}>, current: string|null}} catalog
 * @param {{recent?: boolean}} opts recent：刚刚换过声音，这时“继续”“三号”也算换声音
 * @returns {null | {id: string} | {missing: string, have: string[]}}
 */
export function parseVoiceCommand(text, catalog, { recent = false } = {}) {
  const voices = catalog?.voices || [];
  const t = String(text || '').replace(/[\s，。！？,.!?、]/g, '').replace(/^(呃|嗯|诶|那|好的?|行|贾维斯)+/, '');
  if (!voices.length || !t || t.length > 40) return null;

  const at = voices.findIndex((v) => v.id === catalog.current);
  const next = () => ({ id: voices[(at + 1) % voices.length].id });
  const group = GROUPS.find(([, re]) => re.test(t))?.[0] || null;
  const digit = t.match(/([一二两三123])号/)?.[1] || (group && t.match(/(?:管家|学长|男生|女[声生]|学姐)的?([一二三123])(?!个|道|题|天|点)/)?.[1]);
  const wanted = digit ? NUM[digit] : null;
  const verb = VERB.test(t);

  if (recent && NEXT.test(t)) return next();
  if (group && (verb || (recent && wanted))) {
    const inGroup = voices.filter((v) => v.group === group);
    if (!inGroup.length) return null;
    if (wanted) {
      const hit = inGroup.find((v) => numberOf(v.label) === wanted);
      return hit ? { id: hit.id } : { missing: `${group}${wanted}号`, have: inGroup.map((v) => v.label) };
    }
    // 只说了哪一类：已经在这一类里就换下一个，否则用这一类的第一个
    const i = inGroup.findIndex((v) => v.id === catalog.current);
    return { id: inGroup[(i + 1) % inGroup.length].id };
  }
  // “三号”：指当前这一类里的几号
  if (recent && wanted && /^(换成?|切到?|听听|试试|用)?[一二两三123]号(声音|音色)?(吧|呢)?$/.test(t)) {
    const g = voices[at]?.group;
    const inGroup = voices.filter((v) => v.group === g);
    const hit = inGroup.find((v) => numberOf(v.label) === wanted);
    return hit ? { id: hit.id } : { missing: `${g}${wanted}号`, have: inGroup.map((v) => v.label) };
  }
  if (/(换|切|改)[^，。]{0,4}(声音|音色|嗓音)/.test(t) || /^下一个(声音|音色)/.test(t)) return next();
  return null;
}

const CN = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
/** “沉稳管家 3” → “管家三号”，念起来自然。 */
export function voiceSpokenName(label) {
  const n = numberOf(label);
  const g = String(label).replace(/\s*\d+\s*$/, '').replace(/^(沉稳|温暖|知性)/, '');
  return n ? `${g}${CN[n] || n}号` : g;
}
