import {courseOf,isCode} from './courses.mjs';
const excluded=/题库|试卷|卷子|试题|题目册|解析册|考试记录|真题|模拟题|验收|考卷|错题|作答|题解|考试情报|考试与作业|规划|复习计划|索引目录|使用说明|备考计划|对照表|逐字稿|旧版|历史补充|归档|往年|往届|\/90 |\/98 |\/99 |[Pp]ast.?[Pp]aper|quiz|kahoot|exam.?paper|question.?bank|mock|transcript|solution|answer.?sheet|\.codex\/|课后题|测验|练习册|习题|练习题|选择题|question.?paper|practice.?paper/i;
// 同一课程目录里可能放有外校的旧资料。文件名明确写了其他课号时，只允许按文件名专门查它。
export function otherCourseFile(path,course){
  const file=String(path||'').split('/').pop().replace(/^\d{6,}__/, '');
  const head=file.match(/^(CSCI|ENGR|CPT|MATH|EEE|ENG|CAN|CS|CSE)[ _-]?(\d{3})(?!\d)/i);
  return !!head && isCode(course) && head[1].toUpperCase()+head[2]!==course;
}
export function courseMaterial(r) {
  const code=courseOf({path:r.source_path,project:r.project});
  return isCode(code) && !otherCourseFile(r.source_path,code)
    && !/(?:^|[ _./-])(?:example[ _-]?(?:exam|questions?)|sample[ _-]?(?:exam|questions?)|past[ _-]?exam|exam[ _-]?questions?|quicklook)(?:$|[ _./-])/i.test(r.source_path)
    && ['course_doc','obsidian'].includes(r.source_type) && !excluded.test(r.source_path)
    && !/"filenameOnly"\s*:\s*true/.test(r.meta_json||'');
}
