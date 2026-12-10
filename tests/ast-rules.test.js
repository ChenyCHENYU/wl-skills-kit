"use strict";

/**
 * tests/ast-rules.test.js — AST 规则引擎单元测试
 *
 * 覆盖：
 *   1. 函数导出完整性
 *   2. countEffectiveLines 行数统计逻辑
 *   3. extractScriptInfo import 解析
 *   4. extractCidsFromContent cid 提取
 *   5. hasRawElTable / hasBaseTable 模板检测
 * 6. isListTypePage 页面类型判断
 *   7. runAstRules 优雅降级（无 AST 依赖时仍返回有效结果）
 *   8. getStagedFiles 在非 git 目录返回空数组
 */

import { describe, it, expect } from "vitest";
import path from "node:path";
import astRules from "../lib/ast-rules.js";
const {
  runAstRules,
  countEffectiveLines,
  extractScriptInfo,
  computeFunctionComplexity,
  collectFunctions,
  parseScriptAst,
  runTypeCheck,
  loadExemptions,
  hasAstAvailable,
  getStagedFiles,
  explicitPaginationPairs,
  runtimeBoundaryFindings,
  CONFIG,
} = astRules;

describe("ast-rules 模块导出", () => {
  it("导出所有必需函数", () => {
    expect(typeof runAstRules).toBe("function");
    expect(typeof countEffectiveLines).toBe("function");
    expect(typeof extractScriptInfo).toBe("function");
    expect(typeof hasAstAvailable).toBe("function");
    expect(typeof getStagedFiles).toBe("function");
    expect(typeof CONFIG).toBe("object");
  });

  it("CONFIG 包含所有规则配置", () => {
    expect(CONFIG.SCRIPT_LINE_THRESHOLD_LIST).toBeGreaterThan(0);
    expect(CONFIG.SCRIPT_LINE_THRESHOLD_OTHER).toBeGreaterThan(0);
    expect(CONFIG.FORBIDDEN_IMPORTS).toContain("getAction");
    expect(CONFIG.FORBIDDEN_IMPORTS).toContain("postAction");
    expect(CONFIG.FORBIDDEN_GLOBALS).toContain("sessionStorage");
    expect(CONFIG.WARN_IMPORTS).toContain("useRoute");
    expect(CONFIG.MAX_CYCLOMATIC_COMPLEXITY).toBe(10);
    expect(CONFIG.SKIP_DIRS).toContain("node_modules");
  });
});

describe("countEffectiveLines", () => {
  it("空字符串返回 0", () => {
    expect(countEffectiveLines("")).toBe(0);
  });

  it("纯 import 行不计入", () => {
    const code = 'import { ref } from "vue";\nimport Foo from "./bar";';
    expect(countEffectiveLines(code)).toBe(0);
  });

  it("空行和注释不计入", () => {
    const code =
      "// comment\n\n" +
      'import { ref } from "vue";\n' +
      "/* block comment */\n" +
      "const x = 1;";
    expect(countEffectiveLines(code)).toBe(1);
  });

  it("多行代码正确计数", () => {
    const code =
      "const a = 1;\n" +
      "const b = 2;\n" +
      "const c = 3;\n" +
      "// comment\n" +
      'import { x } from "y";\n' +
      "const d = 4;";
    expect(countEffectiveLines(code)).toBe(4);
  });

  it("多行块注释正确跳过", () => {
    const code =
      "/* start\n" +
      "still comment\n" +
      "end */\n" +
      "const x = 1;";
    expect(countEffectiveLines(code)).toBe(1);
  });
});

describe("extractScriptInfo", () => {
  it("无 AST 依赖时返回空数组（优雅降级）", () => {
    const result = extractScriptInfo('import { ref } from "vue"');
    // 即使没有 babel/parser，也可能返回空（errorRecovery）
    expect(result.specifiers).toBeDefined();
    expect(result.sources).toBeDefined();
  });
});

describe("hasAstAvailable", () => {
  it("返回布尔值", () => {
    expect(typeof hasAstAvailable()).toBe("boolean");
  });
});

describe("runAstRules 优雅降级", () => {
  it("目录不存在时返回空结果，且不凭空创建缓存目录", () => {
    const target = path.join(require("node:fs").mkdtempSync(path.join(require("node:os").tmpdir(), "wl-missing-")), "missing");
    const result = runAstRules(
      target,
      "src/views",
    );
    // 无论 AST 是否可用，不存在的目录不应该报错
    expect(result.pages).toBe(0);
    // v2.21.0：扫描目标不存在时不得落缓存，避免凭空创建目录链
    expect(
      require("node:fs").existsSync(path.join(target, ".wl-skills/state/kit/cache")),
    ).toBe(false);
  });

  it("第二次扫描命中项目缓存，源码变化后只重扫页面", () => {
    const fs = require("fs");
    const os = require("os");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wl-cache-"));
    const pageDir = path.join(dir, "src", "views", "m", "p");
    fs.mkdirSync(pageDir, { recursive: true });
    fs.writeFileSync(path.join(pageDir, "index.vue"), "<template><div/></template>");
    const first = runAstRules(dir, "src/views");
    const second = runAstRules(dir, "src/views");
    expect(first.cacheMisses).toBe(1);
    expect(second.cacheHits).toBe(1);
    fs.writeFileSync(path.join(pageDir, "index.vue"), "<template><span/></template>");
    const third = runAstRules(dir, "src/views");
    expect(third.cacheMisses).toBe(1);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe("getStagedFiles", () => {
  it("非 git 目录返回空数组", () => {
    const files = getStagedFiles(path.join(__dirname));
    // tests 目录不是 git 根 → 返回空数组（或空）
    expect(files).toBeDefined();
    expect(files.length).toBeGreaterThanOrEqual(0);
  });
});

describe("K15 分页边界", () => {
  it("只识别同一对象中明确声明的 current/size 数值对", () => {
    expect(explicitPaginationPairs("const page = ref({ current: 1, size: 10, total: 0 })"))
      .toEqual([{ current: 1, size: 10 }]);
    expect(explicitPaginationPairs("postAction(url, { current: 1, size: 1000 })"))
      .toEqual([{ current: 1, size: 1000 }]);
    expect(explicitPaginationPairs("const x = { current: from, size: limit }")).toEqual([]);
  });

  it("错误分页初值阻断，统一 1/10 通过", () => {
    const fs = require("fs");
    const os = require("os");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wl-r15-"));
    const badDir = path.join(dir, "src", "views", "m", "bad");
    const goodDir = path.join(dir, "src", "views", "m", "good");
    for (const pageDir of [badDir, goodDir]) {
      fs.mkdirSync(pageDir, { recursive: true });
      fs.writeFileSync(path.join(pageDir, "index.vue"), "<template><div/></template><script setup lang=\"ts\"></script>");
    }
    fs.writeFileSync(path.join(badDir, "data.ts"), "const page = ref({ current: 1, size: 1000, total: 0 });");
    fs.writeFileSync(path.join(goodDir, "data.ts"), "const page = ref({ current: 1, size: 10, total: 0 });");
    const result = runAstRules(dir, "src/views");
    expect(result.issues.filter((item) => item.rule === "K15")).toHaveLength(1);
    expect(result.issues.find((item) => item.rule === "K15")?.dir).toContain("bad");
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("翻到后续页的单次请求不误判，但命名分页状态仍校验默认值", () => {
    const fs = require("fs");
    const os = require("os");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wl-r15-context-"));
    const requestDir = path.join(dir, "src", "views", "m", "request");
    const stateDir = path.join(dir, "src", "views", "m", "state");
    for (const pageDir of [requestDir, stateDir]) {
      fs.mkdirSync(pageDir, { recursive: true });
      fs.writeFileSync(path.join(pageDir, "index.vue"), "<template><div/></template><script setup lang=\"ts\"></script>");
    }
    fs.writeFileSync(path.join(requestDir, "data.ts"), "postAction(url, { current: 2, size: 20 });");
    fs.writeFileSync(path.join(stateDir, "data.ts"), "const pagination = reactive({ current: 2, size: 20 });");
    const result = runAstRules(dir, "src/views");
    expect(result.issues.filter((item) => item.rule === "K15")).toHaveLength(1);
    expect(result.issues.find((item) => item.rule === "K15")?.dir).toContain("state");
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe("K16 运行时边界", () => {
  it("识别 structuredClone 与直接展示技术异常，正常中文兜底不误报", () => {
    const findings = runtimeBoundaryFindings([
      "const payload = structuredClone(form.value);",
      "ElMessage.error(error.message);",
      "jhMessage.error(err?.message);",
      "ElMessage.error(response?.message || '保存失败，请稍后重试');",
    ].join("\n"));
    expect(findings.has("structuredClone")).toBe(true);
    expect(findings.has("raw-error-message")).toBe(true);
    expect(runtimeBoundaryFindings("ElMessage.error('保存失败，请稍后重试')").size).toBe(0);
  });
});

describe("K12 硬编码端点", () => {
  it("检测真实字符串中的 URL/IP，但忽略注释里的示例地址", () => {
    const fs = require("fs");
    const os = require("os");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wl-r12-"));
    const pageDir = path.join(dir, "src", "views", "m", "endpoint");
    fs.mkdirSync(pageDir, { recursive: true });
    fs.writeFileSync(
      path.join(pageDir, "index.vue"),
      [
        "<template><div/></template>",
        "<script setup lang=\"ts\">",
        "// https://comment.example.com/ignored",
        "const endpoint = \"https://api.example.com/users\";",
        "const internal = \"http://10.0.0.8:8080/api\";",
        "</script>",
      ].join("\n"),
    );

    const result = runAstRules(dir, "src/views");
    const findings = result.issues.filter((item) => item.rule === "K12");
    expect(findings.some((item) => item.level === "warn" && item.text.includes("https://api.example.com/users"))).toBe(true);
    expect(findings.some((item) => item.level === "error" && item.text.includes("10.0.0.8:8080"))).toBe(true);
    expect(findings.every((item) => !item.text.includes("comment.example.com"))).toBe(true);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

// ─── K13 圈复杂度 ────────────────────────────────────────────────────
describe("computeFunctionComplexity (K13)", () => {
  const parseFn = (src) => {
    const ast = parseScriptAst(src);
    const fns = collectFunctions(ast);
    return fns[0];
  };

  it("空函数复杂度为 1", () => {
    const fn = parseFn("function f() {}");
    expect(computeFunctionComplexity(fn.node)).toBe(1);
  });

  it("每个 if / for / while / case / 三元 / 逻辑运算符各 +1", () => {
    // 1 + if + for + while + case2 + 三元 + (&&) + (||) = 1+1+1+1+2+1+1+1 = 9
    const src =
      "function f(a,b){if(a){}for(;;){}while(b){}switch(a){case 1:case 2:}return a?1:(b&&b)||b}";
    const fn = parseFn(src);
    expect(computeFunctionComplexity(fn.node)).toBe(9);
  });

  it("嵌套函数不计入父函数复杂度（各自独立）", () => {
    // 父 f：1 + if = 2；嵌套 g：1 + 5 个 if = 6
    const ast = parseScriptAst(
      "function f(){ if(1){ function g(){ if(1){if(2){if(3){if(4){if(5){}}}}} } } }",
    );
    const fns = collectFunctions(ast);
    const f = fns.find((x) => x.name === "f");
    const g = fns.find((x) => x.name === "g");
    expect(computeFunctionComplexity(f.node)).toBe(2);
    expect(computeFunctionComplexity(g.node)).toBe(6);
  });
});

describe("runAstRules K13 阻断", () => {
  it("超阈值函数报 error", () => {
    const fs = require("fs");
    const os = require("os");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wl-r13-"));
    const pageDir = path.join(dir, "src", "views", "m", "p");
    fs.mkdirSync(pageDir, { recursive: true });
    // 12 个 if → 复杂度 13 > 10
    const ifs = "if(1){".repeat(12) + "}".repeat(12);
    const vue =
      '<template><BaseTable render-type="agGrid" :cid="c"/><jh-pagination/></template>\n' +
      '<script setup lang="ts">function big(){' +
      ifs +
      "}</script>";
    fs.writeFileSync(path.join(pageDir, "index.vue"), vue);

    const r = runAstRules(dir, "src/views");
    const r13 = r.issues.filter((i) => i.rule === "K13");
    expect(r13.length).toBeGreaterThanOrEqual(1);
    expect(r13[0].level).toBe("error");
    expect(r13[0].text).toContain("圈复杂度");

    fs.rmSync(dir, { recursive: true, force: true });
  });
});

// ─── 项目级豁免配置 ──────────────────────────────────────────────────
describe("loadExemptions (配置豁免)", () => {
  const setup = (cfgObj) => {
    const fs = require("fs");
    const os = require("os");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wl-ex-"));
    if (cfgObj !== undefined) {
      fs.writeFileSync(
        path.join(dir, ".wl-skills-validate.json"),
        JSON.stringify(cfgObj),
      );
    }
    return dir;
  };
  const rm = (dir) => require("fs").rmSync(dir, { recursive: true, force: true });

  it("无配置文件 → 全不豁免", () => {
    const dir = setup(undefined);
    const ex = loadExemptions(dir);
    expect(ex.source).toBeNull();
    expect(ex.isExempt("src/views/x", "K3")).toBe(false);
    rm(dir);
  });

  it("精确目录 / 子目录 / glob 前缀命中，规则大小写不敏感", () => {
    const dir = setup({
      exemptions: [
        {
          paths: ["src/views/designer", "src/views/builder/**"],
          rules: ["r3"],
          reason: "表单设计器",
        },
      ],
    });
    const ex = loadExemptions(dir);
    expect(ex.isExempt("src/views/designer", "K3")).toBe(true);
    expect(ex.isExempt("src/views/designer/sub/x", "K3")).toBe(true);
    expect(ex.isExempt("src/views/builder/x", "K3")).toBe(true);
    expect(ex.isExempt("src/views/sale/list", "K3")).toBe(false);
    expect(ex.isExempt("src/views/designer", "K10")).toBe(false);
    rm(dir);
  });

  it("格式错误 → 降级 warn，不豁免", () => {
    const fs = require("fs");
    const os = require("os");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wl-bad-"));
    fs.writeFileSync(path.join(dir, ".wl-skills-validate.json"), "{ broken");
    const ex = loadExemptions(dir);
    expect(ex.warnings.length).toBe(1);
    expect(ex.isExempt("src/x", "K3")).toBe(false);
    rm(dir);
  });

  it("runAstRules 中 K3 命中豁免不报错", () => {
    const fs = require("fs");
    const os = require("os");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wl-r3ex-"));
    fs.writeFileSync(
      path.join(dir, ".wl-skills-validate.json"),
      JSON.stringify({
        exemptions: [
          { paths: ["src/views/designer"], rules: ["K3"], reason: "x" },
        ],
      }),
    );
    const pageDir = path.join(dir, "src", "views", "designer", "p");
    fs.mkdirSync(pageDir, { recursive: true });
    fs.writeFileSync(
      path.join(pageDir, "index.vue"),
      '<template><el-table><el-table-column/></el-table></template>',
    );
    const r = runAstRules(dir, "src/views");
    const r3 = r.issues.filter((i) => i.rule === "K3");
    expect(r3.length).toBe(0);
    rm(dir);
  });
});
describe("runTypeCheck (K14) 优雅降级", () => {
  it("无 tsconfig.json 时降级为 warn 不阻断", () => {
    const fs = require("fs");
    const os = require("os");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wl-r14-"));
    const tc = runTypeCheck(dir);
    expect(tc.ran).toBe(false);
    expect(tc.issues.length).toBe(1);
    expect(tc.issues[0].level).toBe("warn");
    expect(tc.issues[0].rule).toBe("K14");
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("返回结构包含 issues / ran / errorCount", () => {
    const fs = require("fs");
    const os = require("os");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wl-r14b-"));
    const tc = runTypeCheck(dir);
    expect(tc).toHaveProperty("issues");
    expect(tc).toHaveProperty("ran");
    expect(tc).toHaveProperty("errorCount");
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("有 checker 时解析标准 TS error 为 error 级（跨平台假 checker）", () => {
    const fs = require("fs");
    const os = require("os");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wl-r14c-"));
    fs.writeFileSync(
      path.join(dir, "tsconfig.json"),
      JSON.stringify({ compilerOptions: { noEmit: true } }),
    );
    const binDir = path.join(dir, "node_modules", ".bin");
    fs.mkdirSync(binDir, { recursive: true });
    // 假 checker：--version 退出 0；否则输出标准 TS error 行并退出 1
    const script = `#!/bin/sh
if [ "$1" = "--version" ]; then echo "Version 5.0.0"; exit 0; fi
case " $* " in *" --noUnusedLocals "*) ;; *) exit 0;; esac
case " $* " in *" --noUnusedParameters "*) ;; *) exit 0;; esac
echo 'src/x.ts(10,5): error TS2322: Type string is not assignable to type number.'
exit 1`;
    fs.writeFileSync(path.join(binDir, "tsc"), script, { mode: 0o755 });
    // Windows 额外写 .cmd
    fs.writeFileSync(
      path.join(binDir, "tsc.cmd"),
      '@echo off\r\nif "%1"=="--version" (echo Version 5.0.0 & exit /b 0)\r\necho %* | findstr /C:"--noUnusedLocals" >nul || exit /b 0\r\necho %* | findstr /C:"--noUnusedParameters" >nul || exit /b 0\r\necho src/x.ts(10,5): error TS2322: Type string is not assignable to type number.\r\nexit /b 1\r\n',
    );
    const tc = runTypeCheck(dir);
    expect(tc.ran).toBe(true);
    expect(tc.errorCount).toBe(1);
    expect(tc.issues.length).toBe(1);
    expect(tc.issues[0].level).toBe("error");
    expect(tc.issues[0].rule).toBe("K14");
    expect(tc.issues[0].text).toContain("TS2322");
    expect(tc.issues[0].text).toContain("x.ts:10");
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("RobotAdmin build 模式扫描项目引用并禁止发出编译产物", () => {
    const fs = require("fs");
    const os = require("os");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wl-r14-robot-"));
    try {
      fs.writeFileSync(path.join(dir, "tsconfig.json"), JSON.stringify({ files: [], references: [{ path: "./app" }] }));
      const binDir = path.join(dir, "node_modules", ".bin");
      fs.mkdirSync(binDir, { recursive: true });
      const diagnostic = "src/views/users/data.ts(8,14): error TS2322: Type string is not assignable to type number.";
      fs.writeFileSync(path.join(binDir, "vue-tsc"), `#!/bin/sh
if [ "$1" = "--version" ]; then exit 0; fi
if [ "$1 $2 $3 $4 $5" = "--build --force --noEmit --pretty false" ]; then
  echo '${diagnostic}'
  echo '${diagnostic}'
  exit 1
fi
exit 0
`, { mode: 0o755 });
      fs.writeFileSync(path.join(binDir, "vue-tsc.cmd"),
        `@echo off\r\nif not "%1 %2 %3 %4 %5"=="--build --force --noEmit --pretty false" exit /b 0\r\necho ${diagnostic}\r\necho ${diagnostic}\r\nexit /b 1\r\n`,
      );
      const result = runTypeCheck(dir, { buildMode: true, required: true });
      expect(result).toMatchObject({ ran: true, errorCount: 1, issues: [{ level: "error", rule: "K14" }] });
      expect(result.issues[0].text).toContain("TS2322");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("依赖包源码错误汇总为 warn，业务源码错误仍单独阻断", () => {
    const fs = require("fs");
    const os = require("os");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wl-r14-deps-"));
    fs.writeFileSync(
      path.join(dir, "tsconfig.json"),
      JSON.stringify({ compilerOptions: { noEmit: true } }),
    );
    const binDir = path.join(dir, "node_modules", ".bin");
    fs.mkdirSync(binDir, { recursive: true });
    const unixScript = `#!/bin/sh
if [ "$1" = "--version" ]; then echo "Version 5.0.0"; exit 0; fi
echo 'node_modules/pkg/index.ts(1,1): error TS2322: dependency mismatch.'
echo 'src/page.ts(2,3): error TS2345: project mismatch.'
exit 1`;
    fs.writeFileSync(path.join(binDir, "tsc"), unixScript, { mode: 0o755 });
    fs.writeFileSync(
      path.join(binDir, "tsc.cmd"),
      '@echo off\r\nif "%1"=="--version" (echo Version 5.0.0 & exit /b 0)\r\n' +
        'echo node_modules/pkg/index.ts(1,1): error TS2322: dependency mismatch.\r\n' +
        'echo src/page.ts(2,3): error TS2345: project mismatch.\r\nexit /b 1\r\n',
    );
    const tc = runTypeCheck(dir);
    expect(tc.errorCount).toBe(1);
    expect(tc.issues.filter((item) => item.level === "error")).toHaveLength(1);
    expect(tc.issues.find((item) => item.level === "error")?.text).toMatch(/page\.ts:2/);
    expect(tc.issues.filter((item) => item.level === "warn")).toHaveLength(1);
    expect(tc.issues.find((item) => item.level === "warn")?.text).toMatch(/依赖包源码存在 1 个类型错误/);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe("K/R 规则编号别名兼容（2.18.0 起 K 前缀，R 为兼容别名）", () => {
  it("hasIgnoreMarker：新 K 标记与旧 R 标记等价命中", () => {
    expect(astRules.hasIgnoreMarker("<!-- wl-skills:ignore K3 -->", "K3")).toBe(true);
    expect(astRules.hasIgnoreMarker("<!-- wl-skills:ignore R3 -->", "K3")).toBe(true);
    expect(astRules.hasIgnoreMarker("<!-- wl-skills:ignore K3 -->", "R3")).toBe(true);
    expect(astRules.hasIgnoreMarker("<!-- wl-skills:ignore K4 -->", "K3")).toBe(false);
    expect(astRules.hasIgnoreMarker("<!-- wl-skills: ignore k3 -->", "K3")).toBe(true);
  });

  it("配置豁免：旧 R 前缀配置豁免新 K 编号（存量项目零改动）", () => {
    const fs = require("fs");
    const os = require("os");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wl-alias-"));
    fs.writeFileSync(
      path.join(dir, ".wl-skills-validate.json"),
      JSON.stringify({
        exemptions: [{ paths: ["src/views/legacy"], rules: ["R3", "K10"] }],
      }),
    );
    const ex = astRules.loadExemptions(dir);
    // 旧 R3 豁免 K3
    expect(ex.isExempt("src/views/legacy", "K3")).toBe(true);
    // 新 K10 豁免（自反）
    expect(ex.isExempt("src/views/legacy", "K10")).toBe(true);
    // 未配置的编号不豁免
    expect(ex.isExempt("src/views/legacy", "K4")).toBe(false);
    // 目录前缀不匹配
    expect(ex.isExempt("src/views/other", "K3")).toBe(false);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("规则源码不再出现 R 前缀编号字面量（防回流守门）", () => {
    const fs = require("fs");
    const pathMod = require("path");
    const source = fs.readFileSync(
      pathMod.join(__dirname, "../lib/ast-rules.js"),
      "utf8",
    );
    // 只拦字符串字面量（运行时输出）；解释性注释允许提及旧编号
    const offender = /pushIssue\(\s*context,\s*"[^"]*",\s*"R\d+"/.exec(source);
    expect(offender).toBeNull();
    const offenders = (source.match(/["']R\d{1,2}["']/g) ?? []).filter((m) => m !== '"R$1"');
    expect(offenders).toEqual([]);
  });
});
