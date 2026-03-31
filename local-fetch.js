/**
 * local-fetch.js
 * 低速抓取：每个请求间隔 1 秒，每家公司间隔 3 秒
 * 避免触发 NFRA CDN 的防爬策略
 * 
 * 用法: node local-fetch.js
 * 
 * 支持断点续传：已有 JSON 文件的公司会跳过
 * 要强制重新抓取某家公司，删除 data/company_ORGID.json 即可
 */
const fs = require("fs");
const path = require("path");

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
const DELAY_BETWEEN_PAGES = 1000;    // 每页之间 1 秒
const DELAY_BETWEEN_COMPANIES = 5000; // 每家公司之间 5 秒

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function fetchPage(orgid, classid, pageIndex) {
  const url = `${NFRA_API}?orgid=${orgid}&classid=${classid}&pageSize=${PAGE_SIZE}&pageIndex=${pageIndex}`;
  const res = await fetch(url, {
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      "Accept": "application/json, text/plain, */*",
      "Accept-Language": "zh-CN,zh;q=0.9",
      "Referer": "https://www.nfra.gov.cn/cn/view/pages/zaixianfuwu/productList.html",
    },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  if (json.rptCode !== 200) throw new Error(`rptCode: ${json.rptCode}`);
  return json.data;
}

async function fetchCompany(company) {
  const { orgid, classid, name } = company;
  process.stdout.write(`  [抓取] ${name} (${orgid}) ... `);

  // 第一页获取 total
  const first = await fetchPage(orgid, classid, 1);
  const total = first.total;
  const totalPages = Math.ceil(total / PAGE_SIZE);

  let all = [];
  for (const row of first.rows) {
    all.push({ id: row.id, name: (row.name || "").trim() });
  }

  // 逐页抓取，每页之间加延迟
  for (let p = 2; p <= totalPages; p++) {
    await sleep(DELAY_BETWEEN_PAGES);
    process.stdout.write(`${p}/${totalPages} `);
    const data = await fetchPage(orgid, classid, p);
    for (const row of data.rows) {
      all.push({ id: row.id, name: (row.name || "").trim() });
    }
  }

  // 反转：最后一页最后一个在最前面
  all.reverse();

  const now = new Date().toISOString();
  console.log(`=> ${total} 产品 OK`);

  return {
    orgid,
    classid,
    name,
    total,
    lastFullUpdate: now,
    lastCheckTime: now,
    products: all.map((p) => ({
      id: p.id,
      name: p.name,
      addedAt: now,
      isNew: false,
    })),
  };
}

async function main() {
  console.log("=== NFRA 产品数据全量抓取（低速模式） ===");
  console.log(`共 ${COMPANIES.length} 家公司`);
  console.log(`页间延迟: ${DELAY_BETWEEN_PAGES}ms, 公司间延迟: ${DELAY_BETWEEN_COMPANIES}ms\n`);

  const outDir = path.join(__dirname, "data");
  if (!fs.existsSync(outDir)) fs.mkdirSync(outDir);

  let totalProducts = 0;
  let successCount = 0;
  let skipCount = 0;

  for (let i = 0; i < COMPANIES.length; i++) {
    const company = COMPANIES[i];
    const filePath = path.join(outDir, `company_${company.orgid}.json`);

    // 断点续传：已有文件则跳过
    if (fs.existsSync(filePath)) {
      const existing = JSON.parse(fs.readFileSync(filePath, "utf-8"));
      console.log(`  [跳过] ${company.name} (${company.orgid}) - 已有 ${existing.total} 条`);
      totalProducts += existing.total;
      skipCount++;
      continue;
    }

    try {
      const data = await fetchCompany(company);
      totalProducts += data.total;
      successCount++;

      fs.writeFileSync(filePath, JSON.stringify(data));
    } catch (e) {
      console.log(`失败: ${e.message}`);
      console.log(`  [提示] 可能触发了频率限制，等待 30 秒后继续...`);
      await sleep(30000);
      // 重试一次
      try {
        const data = await fetchCompany(company);
        totalProducts += data.total;
        successCount++;
        fs.writeFileSync(filePath, JSON.stringify(data));
      } catch (e2) {
        console.log(`  [重试失败] ${company.name}: ${e2.message}`);
        console.log(`  稍后再运行脚本会自动续传`);
      }
    }

    // 公司之间延迟
    if (i < COMPANIES.length - 1) {
      await sleep(DELAY_BETWEEN_COMPANIES);
    }
  }

  console.log(`\n=== 完成！ ===`);
  console.log(`成功: ${successCount}, 跳过: ${skipCount}, 总产品: ${totalProducts}`);
  console.log(`JSON 文件: ${outDir}/`);
  
  // 检查是否全部完成
  const missing = COMPANIES.filter(c => !fs.existsSync(path.join(outDir, `company_${c.orgid}.json`)));
  if (missing.length > 0) {
    console.log(`\n还有 ${missing.length} 家未完成，再次运行本脚本即可继续：`);
    missing.forEach(c => console.log(`  - ${c.name} (${c.orgid})`));
  } else {
    console.log(`\n全部 ${COMPANIES.length} 家公司数据已齐全！`);
    console.log(`下一步: node upload.js`);
  }
}

main().catch(console.error);
