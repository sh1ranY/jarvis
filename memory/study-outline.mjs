// Ask the canonical course service for headings only. The user's terms and
// all ranking stay local. The in-memory result is for one turn, never a vault.
import {isCode} from './courses.mjs';

export function outlineSQL(course) {
  if(typeof course!=='string'||!isCode(course)||!/^(?:CSCI|ENGR)[1-9][0-9]{2}$/.test(course))return;
  // Remove literal backslashes before splitting JSON-escaped newlines so a
  // LaTeX \nabla or a quoted string cannot fabricate another line.
  return "SELECT u.course,u.layout,u.id,u.updated_at,length(trim(coalesce(u.md,''))) AS chars,"+
    "(SELECT json_group_array(substr(trim(j.value),1,180)) "+
    "FROM json_each('['||replace(json_quote(replace(coalesce(u.md,''),char(92),' ')),char(92)||'n','\",\"')||']') AS j "+
    "WHERE ltrim(j.value) GLOB '# *' OR ltrim(j.value) GLOB '## *' OR ltrim(j.value) GLOB '### *' OR ltrim(j.value) GLOB '#### *') AS headings "+
    "FROM units AS u WHERE u.course='"+course+"' ORDER BY u.layout,u.id";
}
