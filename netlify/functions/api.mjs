import { getStore } from "@netlify/blobs";

// ============================================================
// 公司配置
// ============================================================
const COMPANIES = [
  { orgid: 338105, classid: 1, name: "中美联泰大都会人寿" },
  { orgid: 708798, classid: 1, name: "友邦人寿" },
  { orgid: 494284, classid: 1, name: "中宏人寿" },
  { orgid: 338609, classid: 1, name: "中英人寿" },
  { orgid: 338406, classid: 1, name: "中意人寿" },
  { orgid: 532602, classid: 1, name: "中信保诚人寿" },
  { orgid: 339180, classid: 1, name: "工银安盛人寿" },
  { orgid: 337119, classid: 1, name: "招商信诺人寿" },
  { orgid: 754163, classid: 1, name: "安联人寿" },
  { orgid: 340077, classid: 1, name: "汇丰人寿" },
  { orgid: 494229, classid: 1, name: "复星保德信人寿" },
  { orgid: 497955, classid: 1, name: "同方全球人寿" },
  { orgid: 337517, classid: 1, name: "中国人寿" },
  { orgid: 341065, classid: 1, name: "平安人寿" },
  { orgid: 341032, classid: 1, name: "平安健康" },
  { orgid: 377726, classid: 1, name: "太平洋人寿" },
  { orgid: 733135, classid: 1, name: "太平洋健康" },
  { orgid: 377543, classid: 1, name: "太平人寿" },
  { orgid: 540031, classid: 1, name: "泰康人寿" },
  { orgid: 341500, classid: 1, name: "中国人民人寿" },
  { orgid: 341347, classid: 1, name: "中国人民健康" },
  { orgid: 378439, classid: 1, name: "新华人寿" },
  { orgid: 476145, classid: 1, name: "中邮人寿" },
  { orgid: 378915, classid: 1, name: "阳光人寿" },
  { orgid: 476792, classid: 1, name: "华泰人寿" },
  { orgid: 738942, classid: 1, name: "国民养老" },
];

const NFRA_API = "https://www.nfra.gov.cn/cbircweb/recordproduct/getProductList";
const PAGE_SIZE = 50;

// ============================================================
// 工具函数
// ============================================================
function jsonResp(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    },
  });
}

function errResp(msg, status = 500) {
  return jsonResp({ ok: false, error: msg }, status);
}

function getKV() {
  return getStore("nfra-products");
}

// ============================================================
// NFRA API 调用
// ============================================================
async function fetchNfraPage(orgid, classid, pageIndex) {
  const url = `${NFRA_API}?orgid=${orgid}&classid=${classid}&pageSize=${PAGE_SIZE}&pageIndex=${pageIndex}`;
  const res = await fetch(url, {
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
      "Accept": "application/json",
    },
  });
  if (!res.ok) throw new Error(`NFRA HTTP ${res.status}`);
  const json = await res.json();
  if (json.rptCode !== 200) throw new Error(`NFRA rptCode: ${json.rptCode}`);
  return json.data;
}

// ============================================================
// 全量抓取
// ============================================================
async function fullFetch(orgid, classid) {
  const first = await fetchNfraPage(orgid, classid, 1);
  const total = first.total;
  const totalPages = Math.ceil(total / PAGE_SIZE);

  let all = [];
  for (const row of first.rows) {
    all.push({ id: row.id, name: (row.name || "").trim() });
  }

  const BATCH = 15;
  for (let start = 2; start <= totalPages; start += BATCH) {
    const end = Math.min(start + BATCH - 1, totalPages);
    const promises = [];
    for (let p = start; p <= end; p++) {
      promises.push(fetchNfraPage(orgid, classid, p));
    }
    const results = await Promise.all(promises);
    for (const data of results) {
      for (const row of data.rows) {
        all.push({ id: row.id, name: (row.name || "").trim() });
      }
    }
  }

  // 反转：最后一页最后一个在最前面
  all.reverse();

  const now = new Date().toISOString();
  return {
    total,
    products: all.map((p) => ({
      id: p.id,
      name: p.name,
      addedAt: now,
      isNew: false,
    })),
  };
}

// ============================================================
// 增量检查
// ============================================================
async function incrementalCheck(orgid, classid, existingData) {
  const oldTotal = existingData.total;
  const oldLastPage = Math.ceil(oldTotal / PAGE_SIZE);

  const lastPageData = await fetchNfraPage(orgid, classid, oldLastPage);
  const newTotal = lastPageData.total;

  const existingIds = new Set(existingData.products.map((p) => p.id));
  const actualTotalPages = Math.ceil(newTotal / PAGE_SIZE);

  const pagesToCheck = [];

  if (actualTotalPages > oldLastPage) {
    for (let p = actualTotalPages; p > oldLastPage; p--) {
      const data = await fetchNfraPage(orgid, classid, p);
      pagesToCheck.push(data);
    }
  }
  pagesToCheck.push(lastPageData);

  const now = new Date().toISOString();
  let newProducts = [];

  for (const pageData of pagesToCheck) {
    for (let i = pageData.rows.length - 1; i >= 0; i--) {
      const row = pageData.rows[i];
      if (!existingIds.has(row.id)) {
        newProducts.push({
          id: row.id,
          name: (row.name || "").trim(),
          addedAt: now,
          isNew: true,
        });
      }
    }
  }

  if (newProducts.length === 0) {
    return { changed: false };
  }

  newProducts.sort((a, b) => b.id - a.id);
  const updatedProducts = existingData.products.map((p) => ({ ...p, isNew: false }));
  const allProducts = [...newProducts, ...updatedProducts];

  return {
    changed: true,
    total: newTotal,
    products: allProducts,
    newCount: newProducts.length,
  };
}

// ============================================================
// 刷新单个公司
// ============================================================
async function refreshCompany(orgid) {
  const company = COMPANIES.find((c) => c.orgid === Number(orgid));
  if (!company) return { ok: false, error: "未知的公司ID" };

  const store = getKV();
  const kvKey = `company_${orgid}`;
  const existing = await store.get(kvKey, { type: "json" });
  const now = new Date().toISOString();

  let result;
  let mode;

  if (!existing) {
    mode = "full";
    const data = await fullFetch(company.orgid, company.classid);
    result = {
      orgid: company.orgid,
      classid: company.classid,
      name: company.name,
      total: data.total,
      lastFullUpdate: now,
      lastCheckTime: now,
      products: data.products,
    };
  } else {
    mode = "incremental";
    const check = await incrementalCheck(company.orgid, company.classid, existing);

    if (check.changed) {
      result = {
        ...existing,
        total: check.total,
        lastCheckTime: now,
        products: check.products,
      };
      result.newCount = check.newCount;
    } else {
      result = { ...existing, lastCheckTime: now };
      result.newCount = 0;
    }
  }

  await store.setJSON(kvKey, result);

  return {
    ok: true,
    orgid: company.orgid,
    name: company.name,
    mode,
    total: result.total,
    newCount: result.newCount || 0,
    lastCheckTime: result.lastCheckTime,
  };
}

// ============================================================
// 主路由
// ============================================================
export default async (req) => {
  const url = new URL(req.url);
  // 从 redirect 中提取真实路径: /api/xxx -> /.netlify/functions/api/xxx
  // 但 Netlify redirect 会把 /api/companies -> /.netlify/functions/api/companies
  // req.url 此时的 pathname 是 /.netlify/functions/api/xxx
  // 我们需要提取 /api 之后的部分
  let path = url.pathname;
  // 处理 Netlify redirect: /.netlify/functions/api/xxx -> /xxx
  const funcPrefix = "/.netlify/functions/api";
  if (path.startsWith(funcPrefix)) {
    path = path.slice(funcPrefix.length) || "/";
  }

  // OPTIONS
  if (req.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
      },
    });
  }

  try {
    // GET /companies
    if (path === "/companies" && req.method === "GET") {
      const store = getKV();
      const companiesList = [];
      for (const c of COMPANIES) {
        const data = await store.get(`company_${c.orgid}`, { type: "json" });
        if (data) {
          companiesList.push({
            orgid: c.orgid,
            classid: c.classid,
            name: c.name,
            total: data.total,
            lastCheckTime: data.lastCheckTime,
            lastFullUpdate: data.lastFullUpdate,
            hasData: true,
          });
        } else {
          companiesList.push({
            orgid: c.orgid,
            classid: c.classid,
            name: c.name,
            total: 0,
            lastCheckTime: null,
            lastFullUpdate: null,
            hasData: false,
          });
        }
      }
      return jsonResp({ ok: true, companies: companiesList });
    }

    // GET /products/:orgid
    const prodMatch = path.match(/^\/products\/(\d+)$/);
    if (prodMatch && req.method === "GET") {
      const orgid = prodMatch[1];
      const store = getKV();
      const data = await store.get(`company_${orgid}`, { type: "json" });
      if (!data) {
        return jsonResp({
          ok: true,
          orgid: Number(orgid),
          hasData: false,
          total: 0,
          products: [],
          page: 1,
          pageSize: 50,
          totalPages: 0,
        });
      }
      const page = Math.max(1, parseInt(url.searchParams.get("page") || "1", 10));
      const pageSize = Math.min(100, Math.max(10, parseInt(url.searchParams.get("pageSize") || "50", 10)));
      const totalPages = Math.ceil(data.products.length / pageSize);
      const start = (page - 1) * pageSize;
      const pageProducts = data.products.slice(start, start + pageSize);

      return jsonResp({
        ok: true,
        orgid: data.orgid,
        name: data.name,
        hasData: true,
        total: data.total,
        lastCheckTime: data.lastCheckTime,
        lastFullUpdate: data.lastFullUpdate,
        page,
        pageSize,
        totalPages,
        products: pageProducts,
      });
    }

    // POST /refresh/:orgid
    const refMatch = path.match(/^\/refresh\/(\d+)$/);
    if (refMatch && req.method === "POST") {
      const orgid = refMatch[1];
      const result = await refreshCompany(orgid);
      return jsonResp(result);
    }

    return errResp("Not Found", 404);
  } catch (e) {
    return errResp(`Error: ${e.message}`);
  }
};

export const config = {
  path: "/api/*",
};
