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
const PAGES_PER_BATCH = 5; // 每次请求最多抓5页(250条)，确保在10秒内完成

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
// 分批全量抓取：每次只抓 PAGES_PER_BATCH 页
// 前端通过 fromPage 参数控制从哪页开始抓
// 返回 { done, nextPage, total, totalPages, fetched } 供前端判断是否继续
// ============================================================
async function fetchBatch(orgid, classid, fromPage) {
  // 先获取 total（通过第一页）
  let total;
  let startPage = fromPage;

  if (fromPage === 1) {
    const first = await fetchNfraPage(orgid, classid, 1);
    total = first.total;
    // 返回第一页的产品 + 后续页并发
    var products = [];
    for (const row of first.rows) {
      products.push({ id: row.id, name: (row.name || "").trim() });
    }
    startPage = 2;
    // 还能抓 PAGES_PER_BATCH - 1 页
    const totalPages = Math.ceil(total / PAGE_SIZE);
    const endPage = Math.min(startPage + PAGES_PER_BATCH - 2, totalPages);

    if (startPage <= totalPages) {
      const promises = [];
      for (let p = startPage; p <= endPage; p++) {
        promises.push(fetchNfraPage(orgid, classid, p));
      }
      const results = await Promise.all(promises);
      for (const data of results) {
        for (const row of data.rows) {
          products.push({ id: row.id, name: (row.name || "").trim() });
        }
      }
      const nextPage = endPage + 1;
      return {
        products,
        total,
        totalPages,
        nextPage: nextPage > totalPages ? null : nextPage,
        done: nextPage > totalPages,
      };
    } else {
      return { products, total, totalPages, nextPage: null, done: true };
    }
  } else {
    // 非第一批：先快速获取 total
    const probe = await fetchNfraPage(orgid, classid, 1);
    total = probe.total;
    const totalPages = Math.ceil(total / PAGE_SIZE);
    const endPage = Math.min(fromPage + PAGES_PER_BATCH - 1, totalPages);

    const promises = [];
    for (let p = fromPage; p <= endPage; p++) {
      promises.push(fetchNfraPage(orgid, classid, p));
    }
    const results = await Promise.all(promises);
    var products = [];
    for (const data of results) {
      for (const row of data.rows) {
        products.push({ id: row.id, name: (row.name || "").trim() });
      }
    }
    const nextPage = endPage + 1;
    return {
      products,
      total,
      totalPages,
      nextPage: nextPage > totalPages ? null : nextPage,
      done: nextPage > totalPages,
    };
  }
}

// ============================================================
// 增量检查：只查最后一页，看有没有新产品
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
// 主路由
// ============================================================
export default async (req) => {
  const url = new URL(req.url);
  let path = url.pathname;
  if (path.startsWith("/api")) {
    path = path.slice(4) || "/";
  }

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
          ok: true, orgid: Number(orgid), hasData: false,
          total: 0, products: [], page: 1, pageSize: 50, totalPages: 0,
        });
      }
      const page = Math.max(1, parseInt(url.searchParams.get("page") || "1", 10));
      const pageSize = Math.min(100, Math.max(10, parseInt(url.searchParams.get("pageSize") || "50", 10)));
      const totalPages = Math.ceil(data.products.length / pageSize);
      const start = (page - 1) * pageSize;
      const pageProducts = data.products.slice(start, start + pageSize);

      return jsonResp({
        ok: true, orgid: data.orgid, name: data.name, hasData: true,
        total: data.total, lastCheckTime: data.lastCheckTime,
        lastFullUpdate: data.lastFullUpdate,
        page, pageSize, totalPages, products: pageProducts,
      });
    }

    // POST /refresh/:orgid?fromPage=N
    // 分批全量抓取。前端循环调用:
    //   第1次: POST /refresh/708798?fromPage=1
    //   返回 { done:false, nextPage:6, ... }
    //   第2次: POST /refresh/708798?fromPage=6
    //   ...直到 done:true
    // 如果已有数据且 fromPage 未指定，则做增量检查
    const refMatch = path.match(/^\/refresh\/(\d+)$/);
    if (refMatch && req.method === "POST") {
      const orgid = refMatch[1];
      const company = COMPANIES.find((c) => c.orgid === Number(orgid));
      if (!company) return errResp("未知的公司ID", 404);

      const store = getKV();
      const kvKey = `company_${orgid}`;
      const fromPage = parseInt(url.searchParams.get("fromPage") || "0", 10);
      const now = new Date().toISOString();

      // fromPage > 0 表示全量分批抓取模式
      if (fromPage > 0) {
        const batch = await fetchBatch(company.orgid, company.classid, fromPage);

        // 读取已有的临时数据（分批过程中逐步追加）
        const tempKey = `temp_${orgid}`;
        const tempData = await store.get(tempKey, { type: "json" });
        const existingProducts = tempData ? tempData.products : [];
        const allProducts = [...existingProducts, ...batch.products.map(p => ({
          id: p.id, name: p.name, addedAt: now, isNew: false,
        }))];

        if (batch.done) {
          // 全部抓取完成，反转并保存正式数据
          allProducts.reverse();
          const finalData = {
            orgid: company.orgid,
            classid: company.classid,
            name: company.name,
            total: batch.total,
            lastFullUpdate: now,
            lastCheckTime: now,
            products: allProducts,
          };
          await store.setJSON(kvKey, finalData);
          // 清理临时数据
          try { await store.delete(tempKey); } catch(e) {}

          return jsonResp({
            ok: true, done: true, orgid: company.orgid, name: company.name,
            mode: "full", total: batch.total, totalPages: batch.totalPages,
            newCount: 0, lastCheckTime: now,
          });
        } else {
          // 还没抓完，保存临时数据
          await store.setJSON(tempKey, { products: allProducts });

          return jsonResp({
            ok: true, done: false, nextPage: batch.nextPage,
            orgid: company.orgid, name: company.name,
            total: batch.total, totalPages: batch.totalPages,
            fetchedSoFar: allProducts.length,
          });
        }
      }

      // fromPage=0 或未指定: 自动判断模式
      const existing = await store.get(kvKey, { type: "json" });

      if (!existing) {
        // 没有数据，启动分批全量抓取（第一批）
        const batch = await fetchBatch(company.orgid, company.classid, 1);
        const products = batch.products.map(p => ({
          id: p.id, name: p.name, addedAt: now, isNew: false,
        }));

        if (batch.done) {
          // 小公司一批就搞定了
          products.reverse();
          const finalData = {
            orgid: company.orgid, classid: company.classid, name: company.name,
            total: batch.total, lastFullUpdate: now, lastCheckTime: now,
            products,
          };
          await store.setJSON(kvKey, finalData);
          return jsonResp({
            ok: true, done: true, orgid: company.orgid, name: company.name,
            mode: "full", total: batch.total, totalPages: batch.totalPages,
            newCount: 0, lastCheckTime: now,
          });
        } else {
          // 需要继续抓取
          const tempKey = `temp_${orgid}`;
          await store.setJSON(tempKey, { products });
          return jsonResp({
            ok: true, done: false, nextPage: batch.nextPage,
            orgid: company.orgid, name: company.name,
            total: batch.total, totalPages: batch.totalPages,
            fetchedSoFar: products.length,
          });
        }
      } else {
        // 已有数据，增量检查
        const check = await incrementalCheck(company.orgid, company.classid, existing);
        if (check.changed) {
          const result = {
            ...existing, total: check.total, lastCheckTime: now,
            products: check.products,
          };
          await store.setJSON(kvKey, result);
          return jsonResp({
            ok: true, done: true, orgid: company.orgid, name: company.name,
            mode: "incremental", total: check.total,
            newCount: check.newCount, lastCheckTime: now,
          });
        } else {
          existing.lastCheckTime = now;
          await store.setJSON(kvKey, existing);
          return jsonResp({
            ok: true, done: true, orgid: company.orgid, name: company.name,
            mode: "incremental", total: existing.total,
            newCount: 0, lastCheckTime: now,
          });
        }
      }
    }

    return errResp("Not Found", 404);
  } catch (e) {
    return errResp(`Error: ${e.message}`);
  }
};

export const config = {
  path: "/api/*",
};
