"use strict";

function paginationStart(doc, indent) {
  const tag = doc.paginationComponent || "jh-pagination";
  const layout = tag === "el-pagination" ? '\n' + indent + '  layout="total, sizes, prev, pager, next, jumper"' : "";
  return indent + "<" + tag + layout;
}

function listBindings(doc) {
  const latest = doc.generator?.revision >= 3;
  const ordinary = doc.pattern === "list";
  return {
    latest,
    queryHandler: latest || ordinary ? "search" : "select",
    sizeHandler: latest ? "search" : ordinary ? "changePageSize" : "select",
    selectBinding: doc.generator?.revision === 3 ? "  select: selectRows," : "  select,",
  };
}

function emitBaseQuery(doc, indent) {
  const { queryHandler } = listBindings(doc);
  return [
    "<BaseQuery",
    '  :form="queryParam"',
    '  :items="queryItems"',
    `  :columns="${doc.queryColumns || 4}"`,
    ...(queryHandler === "search" ? ['  :auto-select="false"'] : []),
    `  @select="${queryHandler}"`,
    `  @reset="${queryHandler}"`,
    "/>",
  ].map(line => indent + line);
}

function emitPager(doc, indent) {
  return [
    paginationStart(doc, indent),
    indent + '  v-show="page.total && page.total > 0"',
    indent + '  :total="page.total || 0"',
    indent + '  v-model:currentPage="page.current"',
    indent + '  v-model:pageSize="page.size"',
    indent + '  @current-change="select"',
    indent + `  @size-change="${listBindings(doc).sizeHandler}"`,
    indent + "/>",
  ];
}

function paginationImport(lines, doc) {
  if (doc.paginationComponent === "el-pagination") lines.push('import { ElPagination } from "element-plus";');
}

function dependencyGap(metadata) {
  return metadata?.dependencies?.["element-plus"] || metadata?.devDependencies?.["element-plus"]
    ? null : "el-pagination 需要在本项目 package.json 声明 element-plus，请先核对依赖。";
}

function projectRequirements(doc) {
  if (doc.paginationComponent !== "el-pagination") return [];
  return [{ label: "element-plus 依赖声明", candidates: ["package.json"], inspect(source) {
    return dependencyGap(JSON.parse(source));
  } }];
}

module.exports = { emitBaseQuery, emitPager, listBindings, paginationImport, projectRequirements, dependencyGap };
