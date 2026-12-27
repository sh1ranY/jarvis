// 出处读取。私人版从资料库按路径取，这里从内存里的虚构资料取。
export const source=(archive,id)=>archive.get(id)?.text;
export const withoutRefs=s=>(s||'').replace(/〔[^〕]*〕/g,'').trim();
