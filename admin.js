/* ================================================================
   admin.js — لوحة إدارة متجر بوشي (تعمل من الهاتف)
   ----------------------------------------------------------------
   الأمان:
   • الدخول عبر Supabase Auth (بريد + كلمة مرور). لا توجد كلمة سر في الكود.
   • الصلاحية الفعلية في قاعدة البيانات: جداول RLS تسمح بالكتابة فقط لمن له صف في
     جدول admins. حتى لو عبث أحد بهذا الملف، الخادم يرفض كل ما ليس أدمن.
   • كل نص من القاعدة يُعرض بـ textContent (لا innerHTML) فلا ثغرة XSS.
   ================================================================ */
(function () {
  "use strict";
  var sb = supabase.createClient("https://gwenlqpuctchtultmxxg.supabase.co",
                                 "sb_publishable_qIv3lEo1hLhrW5NX--HdqQ_WKfJOkBj",
                                 { auth: { persistSession: true, autoRefreshToken: true } });
  var app = document.getElementById("app");
  var STATUS = { "new": "جديد", confirmed: "مؤكَّد", delivered: "تم التسليم", cancelled: "ملغى" };

  /* ---------- أدوات ---------- */
  // h("div", {class:"card"}, "نص", elementآخر) — بناء DOM آمن بلا innerHTML
  function h(tag, props) {
    var el = document.createElement(tag);
    Object.keys(props || {}).forEach(function (k) {
      if (k === "on") Object.keys(props.on).forEach(function (ev) { el.addEventListener(ev, props.on[ev]); });
      else if (k === "value" || k === "checked" || k === "disabled" || k === "selected") el[k] = props[k];
      else el.setAttribute(k, props[k]);
    });
    // الأبناء: نص أو عنصر أو مصفوفة (تُسطَّح) — المصفوفة كانت تسبب خطأ appendChild سابقًا
    (function add(list) {
      list.forEach(function (c) {
        if (c == null || c === false) return;
        if (Array.isArray(c)) return add(c);
        el.appendChild(typeof c === "object" ? c : document.createTextNode(String(c)));
      });
    })(Array.prototype.slice.call(arguments, 2));
    return el;
  }
  function toast(msg) {
    var t = document.getElementById("toast"); t.textContent = msg; t.style.display = "block";
    clearTimeout(toast.t); toast.t = setTimeout(function () { t.style.display = "none"; }, 2600);
  }
  function fail(err) { console.error(err); toast("خطأ: " + (err && err.message ? err.message : err)); }
  function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); }
  function slug(s) { return String(s).toLowerCase().trim().replace(/[^a-z0-9_.-]+/g, "-").replace(/^[^a-z0-9]+/, "") || ""; }
  function field(label, input) { return h("div", {}, h("label", {}, label), input); }
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  async function q(promise) { var r = await promise; if (r.error) throw r.error; return r.data; }

  /* ---------- تسجيل الدخول ---------- */
  async function boot() {
    var s = (await sb.auth.getSession()).data.session;
    if (!s) return loginView();
    var me = await sb.from("admins").select("user_id").maybeSingle();   // RLS: يرى صفّه فقط إن كان أدمن
    if (!me.data) {
      clear(app);
      app.appendChild(h("main", {}, h("div", { class: "card" }, h("p", {}, "هذا الحساب ليس أدمن."),
        h("p", { class: "mut" }, "أضفه من SQL Editor: insert into admins select id from auth.users where email='...';"),
        h("button", { on: { click: logout } }, "تسجيل الخروج"))));
      return;
    }
    shell();
  }
  function loginView() {
    clear(app);
    var email = h("input", { type: "email", autocomplete: "username", required: "" });
    var pass = h("input", { type: "password", autocomplete: "current-password", required: "" });
    var btn = h("button", { type: "submit" }, "دخول");
    var form = h("form", { class: "card", on: { submit: async function (e) {
      e.preventDefault(); btn.disabled = true;
      var r = await sb.auth.signInWithPassword({ email: email.value.trim(), password: pass.value });
      btn.disabled = false;
      if (r.error) return toast("بيانات الدخول غير صحيحة");
      boot();
    } } }, h("h2", {}, "لوحة إدارة بوشي"), field("البريد", email), field("كلمة المرور", pass), h("p", {}, btn));
    app.appendChild(h("main", {}, form));
  }
  async function logout() { await sb.auth.signOut(); boot(); }

  /* ---------- الهيكل والتبويبات ---------- */
  var TABS = [["orders", "الطلبات", ordersTab], ["customers", "الزبائن", customersTab], ["products", "المنتجات", productsTab],
              ["cats", "الفئات", catsTab], ["coupons", "الكوبونات", couponsTab], ["settings", "الإعدادات", settingsTab]];
  function shell() {
    clear(app);
    var body = h("main", {});
    var nav = h("nav", {});
    TABS.forEach(function (t) {
      var b = h("button", { on: { click: function () { go(t); } } }, t[1]); b.dataset.k = t[0]; nav.appendChild(b);
    });
    function go(t) {
      nav.querySelectorAll("button").forEach(function (b) { b.className = b.dataset.k === t[0] ? "on" : ""; });
      clear(body); body.appendChild(h("p", { class: "mut" }, "جارٍ التحميل…"));
      t[2](body).catch(fail);
    }
    app.appendChild(h("div", { class: "top" },
      h("header", {}, h("b", {}, "بوشي — الإدارة"), h("button", { class: "sec", on: { click: logout } }, "خروج")), nav));
    app.appendChild(body); go(TABS[0]);
  }

  /* ================= الطلبات ================= */
  async function ordersTab(root) {
    var filter = h("select", {});
    filter.appendChild(h("option", { value: "" }, "كل الحالات"));
    Object.keys(STATUS).forEach(function (k) { filter.appendChild(h("option", { value: k }, STATUS[k])); });
    var list = h("div", {});
    async function load() {
      var qy = sb.from("orders").select("*, order_items(*)").order("created_at", { ascending: false }).limit(60);
      if (filter.value) qy = qy.eq("status", filter.value);
      var rows = await q(qy); clear(list);
      if (!rows.length) list.appendChild(h("p", { class: "mut" }, "لا توجد طلبات."));
      rows.forEach(function (o) { list.appendChild(orderCard(o, function (x) { customerView(root, x.cust_phone, x.cust_name, function () { ordersTab(root).catch(fail); }); })); });
    }
    filter.addEventListener("change", function () { load().catch(fail); });
    clear(root); root.appendChild(h("div", { class: "row" }, filter, h("button", { class: "fit sec", on: { click: function () { load().catch(fail); } } }, "تحديث")));
    root.appendChild(list); await load();
  }
  function orderCard(o, onCustomer) {
    var st = h("select", {});
    Object.keys(STATUS).forEach(function (k) { st.appendChild(h("option", { value: k, selected: k === o.status }, STATUS[k])); });
    var note = h("textarea", { rows: "2", maxlength: "1000", placeholder: "ملاحظة داخلية" }); note.value = o.admin_note || "";
    var items = (o.order_items || []).map(function (i) {
      return h("div", { class: "mut" }, "• " + i.product_name + " (" + i.variant_label + ") × " + i.qty + " = $" + i.line_usd);
    });
    var wa = "https://wa.me/" + String(o.cust_phone).replace(/\D/g, "");
    return h("div", { class: "card" },
      h("div", { class: "row" }, h("b", {}, "#" + o.order_no), h("span", { class: "tag " + o.status }, STATUS[o.status]),
        h("span", { class: "mut" }, new Date(o.created_at).toLocaleString("ar-SY"))),
      h("div", {}, o.cust_name + " — ", h("a", { href: "tel:" + String(o.cust_phone).replace(/[^0-9+]/g, "") }, o.cust_phone),
        " ", h("a", { href: wa, target: "_blank", rel: "noopener noreferrer" }, "واتساب"),
        onCustomer ? h("button", { class: "sec", style: "margin-inline-start:8px;padding:3px 10px", on: { click: function () { onCustomer(o); } } }, "كل طلباته") : null),
      h("div", { class: "mut" }, o.cust_address), o.notes ? h("div", { class: "mut" }, "ملاحظات الزبون: " + o.notes) : null,
      h("div", {}, items),
      h("div", {}, h("b", {}, "الإجمالي: $" + o.total_usd + " (≈ " + Number(o.total_syp).toLocaleString("en-US") + " ل.س)"),
        o.coupon_code ? h("span", { class: "mut" }, "  كوبون " + o.coupon_code + " (−$" + o.discount_usd + ")") : null),
      h("div", { class: "row" }, st, h("button", { class: "fit", on: { click: async function () {
        try { await q(sb.from("orders").update({ status: st.value, admin_note: note.value }).eq("id", o.id)); toast("تم الحفظ"); } catch (e) { fail(e); }
      } } }, "حفظ")), note);
  }

  /* ================= الزبائن (قائمة طلبات كل زبون) =================
     نعرّف "نفس الشخص" برقم الهاتف بعد توحيد صيغته:
       0999123456 = +963999123456 = 00963 999 123 456  ← نفس المفتاح 999123456 */
  function phoneKey(p) {
    var d = String(p || "").replace(/\D/g, "").replace(/^00/, "");
    if (d.indexOf("963") === 0 && d.length > 9) d = d.slice(3);
    return d.replace(/^0+/, "") || d;
  }
  async function customersTab(root) {
    // آخر 1000 طلب (حد PostgREST الافتراضي)؛ يكفي لمتجر بهذا الحجم
    var rows = await q(sb.from("orders").select("id,status,created_at,cust_name,cust_phone,total_usd")
                         .order("created_at", { ascending: false }).limit(1000));
    var map = {}, list = [];
    rows.forEach(function (o) {
      var k = phoneKey(o.cust_phone), c = map[k];
      if (!c) { c = map[k] = { name: o.cust_name, phone: o.cust_phone, count: 0, total: 0, last: o.created_at }; list.push(c); }
      c.count++; if (o.status !== "cancelled") c.total += Number(o.total_usd);   // الملغاة لا تُحسب في الإجمالي
    });
    var search = h("input", { placeholder: "بحث بالاسم أو الرقم…" }), box = h("div", {});
    function render() {
      clear(box); var t = search.value.trim().toLowerCase(), tk = phoneKey(t), n = 0;
      list.forEach(function (c) {
        if (t && c.name.toLowerCase().indexOf(t) < 0 && !(tk && phoneKey(c.phone).indexOf(tk) >= 0)) return;
        n++;
        box.appendChild(h("div", { class: "card row" },
          h("div", {}, h("b", {}, c.name), h("div", { class: "mut" }, c.phone),
            h("div", { class: "mut" }, c.count + " طلب — إجمالي $" + c.total.toFixed(2) + " — آخر طلب " + new Date(c.last).toLocaleDateString("ar-SY"))),
          h("button", { class: "fit", on: { click: function () { customerView(root, c.phone, c.name, function () { customersTab(root).catch(fail); }); } } }, "عرض طلباته")));
      });
      if (!n) box.appendChild(h("p", { class: "mut" }, "لا توجد نتائج."));
    }
    search.addEventListener("input", render);
    clear(root); root.appendChild(h("p", { class: "mut" }, "الزبائن مجمّعون حسب رقم الهاتف (" + list.length + " زبون)."));
    root.appendChild(search); root.appendChild(box); render();
  }
  async function customerView(root, phone, name, back) {
    var key = phoneKey(phone);
    var all = await q(sb.from("orders").select("*, order_items(*)").order("created_at", { ascending: false }).limit(1000));
    var mine = all.filter(function (o) { return phoneKey(o.cust_phone) === key; });
    var total = mine.reduce(function (a, o) { return a + (o.status === "cancelled" ? 0 : Number(o.total_usd)); }, 0);
    clear(root);
    root.appendChild(h("button", { class: "sec", on: { click: back } }, "← رجوع"));
    root.appendChild(h("div", { class: "card" }, h("b", {}, name), h("div", { class: "mut" }, phone),
      h("div", {}, mine.length + " طلب — إجمالي (بدون الملغاة) $" + total.toFixed(2))));
    mine.forEach(function (o) { root.appendChild(orderCard(o, null)); });
  }

  /* ================= المنتجات ================= */
  var catalog = { cats: [], subs: [] };
  async function loadCats() {
    catalog.cats = await q(sb.from("categories").select("*").order("sort"));
    catalog.subs = await q(sb.from("subcategories").select("*").order("sort"));
  }
  async function productsTab(root) {
    await loadCats();
    var search = h("input", { placeholder: "بحث بالاسم أو الرمز…" });
    var only = h("select", {}, h("option", { value: "" }, "الكل"));
    only.appendChild(h("option", { value: "unpriced" }, "غير مسعّرة"));
    only.appendChild(h("option", { value: "hidden" }, "المخفية"));
    var list = h("div", {}), all = [], limit = 40;
    function priced(p) { return (p.product_groups || []).some(function (g) { return (g.product_options || []).some(function (o) { return Number(o.price) > 0; }); }); }
    function render() {
      clear(list); var t = search.value.trim().toLowerCase(), n = 0, hidden = 0;
      all.forEach(function (p) {
        if (t && (p.name + " " + p.id).toLowerCase().indexOf(t) < 0) return;
        if (only.value === "unpriced" && priced(p)) return;
        if (only.value === "hidden" && p.is_active) return;
        if (++n > limit) { hidden++; return; }
        list.appendChild(h("div", { class: "card row" }, h("div", {}, h("b", {}, p.name), h("div", { class: "mut" }, p.id + (p.is_active ? "" : " — مخفي") + (priced(p) ? "" : " — بلا سعر"))),
          h("button", { class: "fit", on: { click: function () { editor(p); } } }, "تعديل")));
      });
      list.appendChild(h("p", { class: "mut" }, "المعروض " + Math.min(n, limit) + " من " + n + " منتج"));
      if (hidden > 0) list.appendChild(h("button", { class: "sec", on: { click: function () { limit += 40; render(); } } }, "عرض المزيد (" + hidden + ")"));
    }
    async function load() {
      all = await q(sb.from("products").select("*, product_groups(*, product_options(*))").order("sort").order("id"));
      all.forEach(function (p) { (p.product_groups || []).sort(function (a, b) { return a.sort - b.sort; });
        p.product_groups.forEach(function (g) { (g.product_options || []).sort(function (a, b) { return a.sort - b.sort; }); }); });
      render();
    }
    search.addEventListener("input", function () { limit = 40; render(); }); only.addEventListener("change", function () { limit = 40; render(); });
    root.__reload = load;
    clear(root);
    root.appendChild(h("div", { class: "row" }, search, only,
      h("button", { class: "fit", on: { click: function () { editor(null); } } }, "+ منتج جديد")));
    root.appendChild(list); await load();
    function editor(p) { productEditor(root, p, load); }
  }

  function productEditor(root, p, reload) {
    var isNew = !p;
    p = p || { id: "p" + Date.now().toString(36), name: "", description: "", image: "", badge: "", sort: 9999, is_active: true,
               category_id: catalog.cats[0] && catalog.cats[0].id, sub_id: "",
               product_groups: [{ id: "packaging", name: "الكمية", sort: 1, product_options: [{ id: "piece", name: "قطعة", price: 0, override: false, is_active: true, sort: 1 }] }] };
    var box = h("div", { class: "card", style: "border:2px solid var(--acc)" });
    var name = h("input", { value: p.name }), desc = h("textarea", { rows: "3" }), img = h("input", { value: p.image || "" });
    desc.value = p.description || "";
    var badge = h("input", { value: p.badge || "", maxlength: "30" }), sort = h("input", { type: "number", value: p.sort });
    var act = h("input", { type: "checkbox", checked: !!p.is_active });
    var cat = h("select", {}), sub = h("select", {});
    catalog.cats.forEach(function (c) { cat.appendChild(h("option", { value: c.id, selected: c.id === p.category_id }, c.name)); });
    function fillSubs() {
      clear(sub);
      catalog.subs.filter(function (s) { return s.category_id === cat.value; }).forEach(function (s) {
        sub.appendChild(h("option", { value: s.id, selected: s.id === p.sub_id }, s.name)); });
    }
    cat.addEventListener("change", fillSubs); fillSubs();
    var groupsBox = h("div", {}), groups = JSON.parse(JSON.stringify(p.product_groups || []));
    var deletedOpts = [], deletedGroups = [];
    function drawGroups() {
      clear(groupsBox);
      groups.forEach(function (g, gi) {
        var gname = h("input", { value: g.name }); gname.addEventListener("input", function () { g.name = gname.value; });
        var gb = h("div", { class: "card" }, h("div", { class: "row" }, h("b", { class: "fit" }, "مجموعة:"), gname,
          h("button", { class: "bad fit", on: { click: function () { if (g._new !== true) deletedGroups.push(g.id); groups.splice(gi, 1); drawGroups(); } } }, "حذف")));
        (g.product_options || []).forEach(function (o, oi) {
          var on = h("input", { value: o.name }), op = h("input", { type: "number", step: "0.01", min: "0", value: o.price });
          var ov = h("input", { type: "checkbox", checked: !!o.override, title: "سعر مستقل (دزينة/طرد)" });
          var ac = h("input", { type: "checkbox", checked: o.is_active !== false, title: "مفعّل" });
          on.addEventListener("input", function () { o.name = on.value; }); op.addEventListener("input", function () { o.price = op.value; });
          ov.addEventListener("change", function () { o.override = ov.checked; }); ac.addEventListener("change", function () { o.is_active = ac.checked; });
          gb.appendChild(h("div", { class: "opt" }, on, op, h("label", {}, ov, " مستقل"), h("label", {}, ac, " فعّال"),
            h("button", { class: "bad", on: { click: function () { if (!o._new) deletedOpts.push([g.id, o.id]); g.product_options.splice(oi, 1); drawGroups(); } } }, "×")));
        });
        gb.appendChild(h("button", { class: "sec", on: { click: function () {
          g.product_options = g.product_options || [];
          g.product_options.push({ id: "o" + Date.now().toString(36), name: "", price: 0, override: false, is_active: true, sort: g.product_options.length + 1, _new: true }); drawGroups(); } } }, "+ خيار"));
        groupsBox.appendChild(gb);
      });
      groupsBox.appendChild(h("button", { class: "sec", on: { click: function () {
        groups.push({ id: "g" + Date.now().toString(36), name: "مجموعة جديدة", sort: groups.length + 1, product_options: [], _new: true }); drawGroups(); } } }, "+ مجموعة"));
    }
    drawGroups();
    var save = h("button", { on: { click: async function () {
      save.disabled = true;
      try {
        if (!name.value.trim()) throw new Error("الاسم مطلوب");
        if (!sub.value) throw new Error("اختر الفرع");
        var row = { id: p.id, name: name.value.trim(), description: desc.value, image: img.value.trim() || null, badge: badge.value,
                    sort: num(sort.value), is_active: act.checked, category_id: cat.value, sub_id: sub.value };
        await q(sb.from("products").upsert(row));
        for (var d = 0; d < deletedGroups.length; d++) await q(sb.from("product_groups").delete().eq("product_id", p.id).eq("id", deletedGroups[d]));
        for (var e = 0; e < deletedOpts.length; e++) await q(sb.from("product_options").delete().eq("product_id", p.id).eq("group_id", deletedOpts[e][0]).eq("id", deletedOpts[e][1]));
        for (var gi = 0; gi < groups.length; gi++) {
          var g = groups[gi];
          await q(sb.from("product_groups").upsert({ product_id: p.id, id: g.id, name: g.name || "خيارات", sort: gi + 1 }));
          var os = g.product_options || [];
          for (var oi = 0; oi < os.length; oi++) {
            var o = os[oi]; if (!String(o.name).trim()) throw new Error("اسم الخيار مطلوب");
            await q(sb.from("product_options").upsert({ product_id: p.id, group_id: g.id, id: o.id, name: o.name.trim(), price: num(o.price),
              override: !!o.override, is_active: o.is_active !== false, sort: oi + 1,
              image: o.image || null, old_price: o.old_price || null, price_by: o.price_by || null }));
          }
        }
        toast("تم الحفظ"); box.remove(); reload();
      } catch (er) { fail(er); } finally { save.disabled = false; }
    } } }, "حفظ المنتج");
    box.appendChild(h("h3", {}, isNew ? "منتج جديد" : "تعديل: " + p.name));
    [["الاسم", name], ["الوصف", desc], ["اسم ملف الصورة (مثل 12.jpg)", img], ["شارة (اختياري)", badge], ["الترتيب", sort], ["الفئة", cat], ["الفرع", sub]]
      .forEach(function (x) { box.appendChild(field(x[0], x[1])); });
    box.appendChild(h("label", {}, act, " ظاهر في المتجر"));
    box.appendChild(h("h4", {}, "الخيارات والأسعار (بالدولار)"));
    box.appendChild(h("p", { class: "mut" }, "سعر القطعة = مجموع الخيارات المختارة، إلا إن اختار الزبون خيارًا «مستقلًا» فيصبح السعر له وحده. السعر 0 = غير مسعّر ولا يُباع."));
    box.appendChild(groupsBox);
    box.appendChild(h("div", { class: "row" }, save, h("button", { class: "sec", on: { click: function () { box.remove(); } } }, "إغلاق")));
    root.insertBefore(box, root.children[1]); box.scrollIntoView({ behavior: "smooth" });
  }

  /* ================= الفئات ================= */
  async function catsTab(root) {
    await loadCats(); clear(root);
    function catRow(c) {
      var nm = h("input", { value: c.name }), so = h("input", { type: "number", value: c.sort }), ac = h("input", { type: "checkbox", checked: c.is_active });
      return h("div", { class: "card" }, h("b", {}, c.id), h("div", { class: "row" }, nm, so, h("label", { class: "fit" }, ac, " ظاهرة"),
        h("button", { class: "fit", on: { click: async function () { try { await q(sb.from("categories").update({ name: nm.value.trim(), sort: num(so.value), is_active: ac.checked }).eq("id", c.id)); toast("تم"); } catch (e) { fail(e); } } } }, "حفظ")));
    }
    function subRow(s) {
      var nm = h("input", { value: s.name }), so = h("input", { type: "number", value: s.sort }), ac = h("input", { type: "checkbox", checked: s.is_active });
      return h("div", { class: "row", style: "margin:4px 14px" }, h("span", { class: "mut fit" }, s.id), nm, so, h("label", { class: "fit" }, ac, " ظاهر"),
        h("button", { class: "fit sec", on: { click: async function () { try { await q(sb.from("subcategories").update({ name: nm.value.trim(), sort: num(so.value), is_active: ac.checked }).eq("category_id", s.category_id).eq("id", s.id)); toast("تم"); } catch (e) { fail(e); } } } }, "حفظ"));
    }
    catalog.cats.forEach(function (c) {
      root.appendChild(catRow(c));
      catalog.subs.filter(function (s) { return s.category_id === c.id; }).forEach(function (s) { root.lastChild.appendChild(subRow(s)); });
    });
    var cid = h("input", { placeholder: "معرّف إنجليزي مثل: toys" }), cname = h("input", { placeholder: "الاسم بالعربية" });
    root.appendChild(h("div", { class: "card" }, h("b", {}, "فئة جديدة"), h("div", { class: "row" }, cid, cname,
      h("button", { class: "fit", on: { click: async function () { try {
        var id = slug(cid.value); if (!id || !cname.value.trim()) throw new Error("املأ الحقلين (المعرّف بأحرف إنجليزية)");
        await q(sb.from("categories").insert({ id: id, name: cname.value.trim(), sort: catalog.cats.length })); catsTab(root); } catch (e) { fail(e); } } } }, "إضافة"))));
    var sc = h("select", {}); catalog.cats.forEach(function (c) { sc.appendChild(h("option", { value: c.id }, c.name)); });
    var sid = h("input", { placeholder: "معرّف إنجليزي" }), sname = h("input", { placeholder: "اسم الفرع" });
    root.appendChild(h("div", { class: "card" }, h("b", {}, "فرع جديد"), h("div", { class: "row" }, sc, sid, sname,
      h("button", { class: "fit", on: { click: async function () { try {
        var id = slug(sid.value); if (!id || !sname.value.trim()) throw new Error("املأ الحقول");
        await q(sb.from("subcategories").insert({ category_id: sc.value, id: id, name: sname.value.trim(), sort: 99 })); catsTab(root); } catch (e) { fail(e); } } } }, "إضافة"))));
  }

  /* ================= الكوبونات ================= */
  async function couponsTab(root) {
    var rows = await q(sb.from("coupons").select("*").order("created_at", { ascending: false })); clear(root);
    rows.forEach(function (c) {
      var ac = h("input", { type: "checkbox", checked: c.is_active });
      root.appendChild(h("div", { class: "card row" },
        h("div", {}, h("b", {}, c.code), h("div", { class: "mut" }, (c.kind === "percent" ? c.value + "%" : "$" + c.value) + " — استُخدم " + c.used_count + (c.max_uses ? "/" + c.max_uses : "") +
          (c.expires_at ? " — ينتهي " + c.expires_at : "") + (Number(c.min_subtotal) ? " — حد أدنى $" + c.min_subtotal : ""))),
        h("label", { class: "fit" }, ac, " فعّال"),
        h("button", { class: "fit", on: { click: async function () { try { await q(sb.from("coupons").update({ is_active: ac.checked }).eq("code", c.code)); toast("تم"); } catch (e) { fail(e); } } } }, "حفظ"),
        h("button", { class: "fit bad", on: { click: async function () { if (!confirm("حذف الكوبون " + c.code + "؟")) return; try { await q(sb.from("coupons").delete().eq("code", c.code)); couponsTab(root); } catch (e) { fail(e); } } } }, "حذف")));
    });
    var code = h("input", { placeholder: "الكود (حروف إنجليزية كبيرة/أرقام)" }), kind = h("select", {}, h("option", { value: "percent" }, "نسبة %"), h("option", { value: "fixed" }, "مبلغ $"));
    var val = h("input", { type: "number", step: "0.01", placeholder: "القيمة" }), min = h("input", { type: "number", placeholder: "حد أدنى للسلة $ (اختياري)" });
    var exp = h("input", { type: "date" }), max = h("input", { type: "number", placeholder: "أقصى عدد استخدامات (اختياري)" });
    root.appendChild(h("div", { class: "card" }, h("b", {}, "كوبون جديد"), field("الكود", code), field("النوع", kind), field("القيمة", val), field("الحد الأدنى", min), field("ينتهي في", exp), field("أقصى استخدامات", max),
      h("p", {}, h("button", { on: { click: async function () { try {
        await q(sb.from("coupons").insert({ code: code.value.trim().toUpperCase(), kind: kind.value, value: num(val.value), min_subtotal: num(min.value),
          expires_at: exp.value || null, max_uses: max.value ? num(max.value) : null }));
        couponsTab(root); } catch (e) { fail(e); } } } }, "إضافة"))));
  }

  /* ================= الإعدادات (سعر الصرف…) ================= */
  async function settingsTab(root) {
    var rows = await q(sb.from("settings").select("*").order("key")); clear(root);
    var info = { syp_rate: "سعر الصرف: 1$ = كم ليرة", whatsapp: "رقم واتساب الطلبات (أرقام فقط بصيغة دولية)", phone_display: "الهاتف الظاهر في الفوتر", contact_email: "البريد الظاهر في الفوتر" };
    rows.forEach(function (s) {
      var inp = h("input", { value: s.value }), prev = h("div", { class: "mut" });
      if (s.key === "syp_rate") { var upd = function () { prev.textContent = num(inp.value) > 0 ? "مثال: $10 = " + Math.round(10 * num(inp.value)).toLocaleString("en-US") + " ل.س" : "أدخل رقمًا أكبر من صفر"; }; inp.addEventListener("input", upd); upd(); }
      root.appendChild(h("div", { class: "card" }, h("b", {}, info[s.key] || s.key), h("div", { class: "row" }, inp,
        h("button", { class: "fit", on: { click: async function () { try {
          var v = inp.value.trim();
          if (s.key === "syp_rate" && !(num(v) > 0)) throw new Error("سعر الصرف يجب أن يكون أكبر من صفر");
          if (s.key === "whatsapp") v = v.replace(/\D/g, "");
          await q(sb.from("settings").update({ value: v }).eq("key", s.key)); toast("تم — يظهر للزبائن فورًا"); } catch (e) { fail(e); } } } }, "حفظ")), prev));
    });
  }

  sb.auth.onAuthStateChange(function (ev) { if (ev === "SIGNED_OUT") loginView(); });
  boot().catch(fail);
})();
