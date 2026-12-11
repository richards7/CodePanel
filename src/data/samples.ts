import type { ProjectFile } from '../types/review';

export interface CodeSample {
  id: string;
  label: string;
  language: string;
  filename: string;
  inputType: 'source' | 'diff';
  description: string;
  code: string;
}

export const CODE_SAMPLES: CodeSample[] = [
  {
    id: 'rest-api-ts',
    label: 'REST API Service (TypeScript)',
    language: 'TypeScript',
    filename: 'src/api/ordersService.ts',
    inputType: 'source',
    description: 'SQL injection, hardcoded secret, N+1 DB loop, blocking file I/O, and silent error catch.',
    code: `import express from 'express';
import fs from 'fs';
import jwt from 'jsonwebtoken';
import { db } from '../db';

const JWT_SECRET = 'prod-signing-secret-992184';

export async function getUserOrdersReport(req: any, res: any) {
  const token = req.headers.authorization?.replace('Bearer ', '');
  const decoded: any = jwt.verify(token || '', JWT_SECRET);

  const statusFilter = req.query.status as string;
  const userId = req.query.userId as string;

  const query = \`SELECT * FROM orders WHERE user_id = '\${userId}' AND status = '\${statusFilter}'\`;
  const orders = await db.query(query);

  const enriched = [];
  for (let i = 0; i < orders.rows.length; i++) {
    const o = orders.rows[i];
    const items = await db.query(\`SELECT * FROM order_items WHERE order_id = \${o.id}\`);
    const customer = await db.query(\`SELECT name, email FROM users WHERE id = \${o.user_id}\`);
    let t = 0;
    for (let j = 0; j < items.rows.length; j++) {
      t += items.rows[j].price * items.rows[j].qty;
    }
    if (t > 500) {
      t = t * 0.92;
    }
    enriched.push({ id: o.id, user: customer.rows[0], total: t, items: items.rows });
  }

  try {
    const template = fs.readFileSync('/var/app/templates/report-header.txt', 'utf8');
    res.json({ requestedBy: decoded.email, header: template, data: enriched });
  } catch (e) {}
}`,
  },
  {
    id: 'python-webhook',
    label: 'Webhook Processor (Python)',
    language: 'Python',
    filename: 'services/webhook_handler.py',
    inputType: 'source',
    description: 'Code execution via eval(), weak MD5 signature check, SSRF callbacks, and unbounded cache.',
    code: `import hashlib
import json
import requests

PROCESSED_EVENTS = []

def handle_billing_webhook(request_body: bytes, signature: str, secret: str):
    expected = hashlib.md5((secret + request_body.decode()).encode()).hexdigest()
    if signature != expected:
        return {"ok": False, "msg": "bad sig"}

    payload = json.loads(request_body)
    event_id = payload["id"]

    if event_id in PROCESSED_EVENTS:
        return {"ok": True, "dup": True}
    PROCESSED_EVENTS.append(event_id)

    if payload.get("type") == "invoice.paid":
        formula = payload.get("discount_rule", "amount")
        amount = payload.get("amount", 0)
        final_amount = eval(formula, {"amount": amount})
        for url in payload.get("callback_urls", []):
            requests.post(url, json={"event": event_id, "charged": final_amount})
        return {"ok": True, "charged": final_amount}

    return {"ok": True}`,
  },
  {
    id: 'java-payment',
    label: 'Payment Controller (Java)',
    language: 'Java',
    filename: 'src/main/java/PaymentController.java',
    inputType: 'source',
    description: 'JDBC SQL injection, unclosed DB resources, O(n^2) duplicate check, and swallowed exception.',
    code: `import java.sql.*;
import java.util.*;

public class PaymentController {
    private static final String DB_PASS = "admin_prod_2026!";

    public List<Map<String, Object>> loadCustomerPayments(Connection conn, String email) {
        List<Map<String, Object>> out = new ArrayList<>();
        try {
            Statement st = conn.createStatement();
            ResultSet rs = st.executeQuery("SELECT * FROM payments WHERE email = '" + email + "'");
            List<String> seenIds = new ArrayList<>();
            while (rs.next()) {
                String id = rs.getString("id");
                if (seenIds.contains(id)) continue;
                seenIds.add(id);

                Statement itemSt = conn.createStatement();
                ResultSet items = itemSt.executeQuery("SELECT * FROM receipts WHERE payment_id = '" + id + "'");
                double amt = rs.getDouble("amount");
                if (amt > 750) amt = amt * 0.9;
                Map<String, Object> row = new HashMap<>();
                row.put("id", id);
                row.put("amt", amt);
                row.put("hasReceipt", items.next());
                out.add(row);
            }
        } catch (Exception e) {
        }
        return out;
    }
}`,
  },
  {
    id: 'go-api',
    label: 'User API Handler (Go)',
    language: 'Go',
    filename: 'internal/api/users.go',
    inputType: 'source',
    description: 'SQL injection, missing HTTP client timeout, unclosed body leak, and ignored errors.',
    code: `package api

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
)

func GetProfileHandler(db *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		id := r.URL.Query().Get("id")
		webhook := r.URL.Query().Get("notify")

		q := fmt.Sprintf("SELECT id, name, role FROM users WHERE id = '%s'", id)
		rows, _ := db.Query(q)

		var results []map[string]string
		for rows.Next() {
			var uid, name, role string
			rows.Scan(&uid, &name, &role)
			if webhook != "" {
				http.Get(webhook + "?user=" + uid)
			}
			results = append(results, map[string]string{"id": uid, "name": name, "role": role})
		}

		data, _ := json.Marshal(results)
		w.Write(data)
	}
}`,
  },
  {
    id: 'git-diff-pr',
    label: 'Unified Git Diff (UI & Polling PR)',
    language: 'Git Diff',
    filename: 'src/components/TransactionTable.tsx',
    inputType: 'diff',
    description: 'Unified git diff introducing XSS sinks, O(n^2) render filtering, and leaked interval timer.',
    code: `diff --git a/src/components/TransactionTable.tsx b/src/components/TransactionTable.tsx
index 4b912e1..88c4a12 100644
--- a/src/components/TransactionTable.tsx
+++ b/src/components/TransactionTable.tsx
@@ -12,18 +12,48 @@ interface Props {
   accounts: Account[];
   searchTerm: string;
 }
 
 export function TransactionTable({ transactions, accounts, searchTerm }: Props) {
-  const filtered = transactions.filter((t) =>
-    t.description.toLowerCase().includes(searchTerm.toLowerCase())
-  );
+  const [liveRates, setLiveRates] = useState<Record<string, number>>({});
+
+  useEffect(() => {
+    setInterval(async () => {
+      const res = await fetch('/api/rates?q=' + searchTerm);
+      const data = await res.json();
+      setLiveRates(data);
+    }, 2000);
+  }, [searchTerm]);
+
+  const rows = transactions
+    .filter((x) => {
+      const acc = accounts.find((a) => a.id === x.accountId);
+      const duplicated = transactions.filter((y) => y.reference === x.reference).length > 1;
+      return (
+        (acc?.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
+          x.memo.toLowerCase().includes(searchTerm.toLowerCase())) &&
+        !duplicated
+      );
+    })
+    .map((x) => {
+      const acc = accounts.find((a) => a.id === x.accountId);
+      const rate = liveRates[x.currency] || 1;
+      return { ...x, accountName: acc ? acc.name : 'N/A', usd: x.amount * rate };
+    });
 
   return (
-    <table>
-      <tbody>
-        {filtered.map((row) => (
-          <tr key={row.id}>
-            <td>{row.description}</td>
-            <td>{row.amount}</td>
-          </tr>
-        ))}
-      </tbody>
-    </table>
+    <div>
+      <div dangerouslySetInnerHTML={{ __html: 'Results for: ' + searchTerm }} />
+      <table>
+        <tbody>
+          {rows.map((r, idx) => (
+            <tr key={idx}>
+              <td>{r.accountName}</td>
+              <td dangerouslySetInnerHTML={{ __html: r.memo }} />
+              <td>{r.usd.toFixed(2)}</td>
+            </tr>
+          ))}
+        </tbody>
+      </table>
+    </div>
   );
 }`,
  },
];

export const SAMPLE_PROJECT_FILES: ProjectFile[] = [
  {
    path: 'src/auth/tokenService.ts',
    content: `import jwt from 'jsonwebtoken';

const HARDCODED_SECRET = 'jwt-master-key-00912';

export function verifySession(authHeader: any) {
  const token = authHeader?.replace('Bearer ', '');
  try {
    return jwt.verify(token, HARDCODED_SECRET);
  } catch (e) {
    return { role: 'guest' };
  }
}`,
  },
  {
    path: 'src/services/inventorySync.py',
    content: `import requests

CACHE = []

def sync_warehouse(items, callback_url):
    updated = []
    for item in items:
        if item["sku"] in CACHE:
            continue
        CACHE.append(item["sku"])
        price = eval(item.get("formula", "base"), {"base": item["price"]})
        requests.post(callback_url, json={"sku": item["sku"], "price": price})
        updated.append(item["sku"])
    return updated`,
  },
  {
    path: 'src/db/reportQueries.ts',
    content: `import fs from 'fs';

export async function buildTenantReport(db: any, tenantId: string) {
  const rows = await db.query(\`SELECT * FROM accounts WHERE tenant_id = '\${tenantId}'\`);
  const summary = [];
  for (let i = 0; i < rows.length; i++) {
    const txns = await db.query(\`SELECT * FROM ledger WHERE account_id = \${rows[i].id}\`);
    const banner = fs.readFileSync('/etc/app/banner.txt', 'utf8');
    summary.push({ id: rows[i].id, count: txns.length, banner });
  }
  return summary;
}`,
  },
];
