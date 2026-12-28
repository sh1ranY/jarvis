// Negative-only classifier for "addressing the assistant" vs "mentioning it".
// Never grants a request. Callers supply their own coefficients. No training data is bundled.
export function mentionScore(input,vector,m){
  if (!m) return;
  let logit=m.intercept;
  if(m.scale){
    if(!vector||vector.length!==m.dimension)return;
    let norm=0,sum=0;
    for(let i=0;i<vector.length;i++){
      norm+=vector[i]*vector[i];
      sum+=vector[i]*m.weight[i];
    }
    if(!(norm>0))return;
    logit+=m.scale*sum/Math.sqrt(norm);
  }
  if(m.gram){
    const chars=Array.from('^'+input+'$'),counts=new Map();
    for(let i=0;i<chars.length;i++){
      for(let j=1;j<=3&&i+j<=chars.length;j++){
        const id=m.grams[chars.slice(i,i+j).join('')];
        if(Array.isArray(id))counts.set(id,(counts.get(id)||0)+1);
      }
    }
    let total=0,num=0;
    for(const [[idf,w],n] of counts){
      const v=idf*(1+Math.log(n));
      total+=v*v;num+=v*w;
    }
    if(total>0)logit+=m.gram*num/Math.sqrt(total);
  }
  if(Number.isFinite(logit))return 1/(1+Math.exp(-logit));
}
