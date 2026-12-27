// 一句话里有没有真的带着密钥、证件号或卡号。只提到“密钥”“密码”这几个字不算。
const SECRET=/\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16})\b|Bearer\s+[A-Za-z0-9._~+/-]{20,}/;
const IDS=/(?<!\d)\d{17}[\dXx](?!\d)|(?<!\d)(?:\d{4}[ -]?){3}\d{4,7}(?!\d)|(?<![A-Za-z0-9])[EG]\d{8}(?!\d)/;
export const sensitiveSentence=s=>SECRET.test(s)||IDS.test(s)||
  /(?:密码|密钥|口令|证件号|护照号|银行卡号|password|api[_ -]?key)\s*(?:为|是|[:：=])\s*[`"'“]?(?=\S*\d)[A-Za-z0-9!@#$%^&*_.+\/-]{6,}/i.test(s);
