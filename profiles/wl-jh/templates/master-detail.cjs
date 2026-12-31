"use strict";

const DEFAULT_LINK = { masterField: "id", detailParam: "mainId", method: "get", trigger: "dblclick" };

function validateLinkage(sub) {
  if (!sub) return ["主从表修订 4 必须声明 subTables[0]。"];
  if (sub.linkage === undefined) return [];
  const { validateSchema } = require("../../../lib/schema-validation.cjs");
  const { definitions } = require("../../../files/.wl-skills/contracts/wl-scenario-template.schema.json");
  const result = validateSchema(definitions.detailLinkage, sub.linkage);
  return result.errors.map(error => error.replace(/^\$/, "subTables[0].linkage"));
}

function detailLink(doc) {
  return { ...DEFAULT_LINK, ...doc.subTables[0].linkage };
}

// AbstractPageQueryHook.select 在返回调用者前已写入列表。必须在原始查询和提交数据之间判断请求归属。
function masterMethods() {
  return `    readonly bottom = createBottomPage();
    readonly detail = createDetailLoader(this.bottom, this);
    masterPending = false;
    masterRequest = 0;

    select = async () => {
      const request = ++this.masterRequest;
      this.masterPending = true;
      this.detail.clearDetail();
      this.tableRef.value?.loading?.();
      try {
        const res = await this._select();
        if (request !== this.masterRequest) return;
        const data = res?.data;
        if (!Array.isArray(data?.records)) {
          ElMessage.error("主表结果格式异常，请核对接口返回。");
          this.clearMaster();
          return;
        }
        this.resolveData(data.records);
        this.list.value = data.records;
        this.page.value.total = data.total ?? data.records.length;
        this.summaryRow.value = data.summary;
        return res;
      } catch {
        if (request === this.masterRequest) this.clearMaster();
      } finally {
        if (request === this.masterRequest) {
          this.masterPending = false;
          this.tableRef.value?.closeLoading?.();
        }
      }
    };

    clearMaster = () => {
      this.list.value = [];
      this.page.value.total = 0;
      this.summaryRow.value = undefined;
      this.tableRef.value?.clearSelection?.();
    };`;
}

function detailLoader(doc) {
  const { masterField, detailParam, method } = detailLink(doc);
  return `export function createDetailLoader(bottom: any, master: any) {
  let latest = 0;
  const masterField = ${JSON.stringify(masterField)};
  const detailParam = ${JSON.stringify(detailParam)};
  function clearDetail() {
    latest += 1;
    bottom.list.value = [];
    delete bottom.queryParam.value[detailParam];
    bottom.tableRef.value?.clearSelection?.();
    bottom.tableRef.value?.closeLoading?.();
  }

  async function loadDetail(row: any) {
    if (master.masterPending) return;
    const key = row?.[masterField];
    if (key == null || String(key).trim() === "") {
      clearDetail();
      ElMessage.warning("当前行缺少关联字段 " + masterField + "，请核对主表接口。");
      return;
    }
    if (!master.list.value.some((item: any) => item[masterField] === key)) return;
    clearDetail();
    const request = latest;
    bottom.queryParam.value[detailParam] = key;
    bottom.tableRef.value?.loading?.();
    try {
      const res = await ${method}Action(API_CONFIG.bottomList, { ...bottom.queryParam.value });
      if (request !== latest) return;
      const rows = res?.data?.records ?? res?.data;
      if (Array.isArray(rows)) bottom.list.value = rows;
      else ElMessage.error("明细结果格式异常，请核对接口返回。");
    } catch {
      // 请求层已显示错误，当前明细保持为空。
    } finally {
      if (request === latest) bottom.tableRef.value?.closeLoading?.();
    }
  }
  return { clearDetail, loadDetail };
}`;
}

function checkEndpoint(operations, endpoint, helpers) {
  const { path, method, key, model, field } = endpoint;
  const { report, canonicalFieldName } = helpers;
  const label = `subTables[0].linkage.${key}=${field}`;
  const matches = path ? operations.filter(row => row.operation.externalPath === path) : [];
  const exact = matches.filter(row => !method || !row.operation.method || String(row.operation.method).toLowerCase() === method);
  if (matches.length && !exact.length) {
    report("error", `${label} 的请求方法 ${method.toUpperCase()} 与 ${path} 的机器契约不符`);
    return null;
  }
  if (exact.length !== 1) {
    report("warn", `${label} 待核对，${path || "接口路径"} 未唯一匹配机器契约中的操作`);
    return null;
  }
  const [{ contract, operation }] = exact;
  const name = operation[model];
  const fields = contract.models?.[name];
  if (!Array.isArray(fields)) report("warn", `${label} 待核对，${path} 的 ${model} 未提供字段清单`);
  else if (!fields.some(item => canonicalFieldName(item?.name) === canonicalFieldName(field))) {
    report("error", `${label} 不在 ${path} 的 ${name} 中，请核对主从关联字段`);
  }
  return { contract, operation };
}

function checkLinkage(spec, contracts, content, helpers) {
  const errors = validateLinkage(spec.subTables[0]);
  if (errors.length) {
    for (const error of errors) helpers.report("error", error);
    return null;
  }
  const { extractApiConfig, extractDeliveryProfile } = require("../../../lib/scenario-extract");
  const api = content ? extractApiConfig(content) : spec.apiConfig;
  const main = content ? extractDeliveryProfile(content) : spec.deliveryProfile;
  const link = detailLink(spec);
  const operations = contracts.flatMap(contract => helpers.machineOperations(contract).map(operation => ({ contract, operation })));
  checkEndpoint(operations, { path: api?.list, method: main?.method, key: "masterField",
    model: "responseModel", field: link.masterField }, helpers);
  return checkEndpoint(operations, { path: api?.bottomList, method: link.method, key: "detailParam",
    model: "requestModel", field: link.detailParam }, helpers);
}

module.exports = { validateLinkage, detailLink, masterMethods, detailLoader, checkLinkage };
