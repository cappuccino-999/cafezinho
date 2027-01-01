(function () {
  "use strict";

  var CFG = window.APP_CONFIG || {};
  var FIRST_ISO = "2026-01-01T00:00:00-03:00";   // o histórico começa em jan/2026
  var FIRST_YEAR = 2026;
  var DAILY_LIMIT = 20;     // máximo de xícaras por dia
  var MESES = ["janeiro","fevereiro","março","abril","maio","junho","julho","agosto","setembro","outubro","novembro","dezembro"];
  var $ = function (id) { return document.getElementById(id); };

  var sb = null;            // cliente do Supabase
  var me = null;            // id do usuário logado
  var profiles = {};        // id -> nome exibido
  var avatars = {};         // id -> foto (data URL)
  var byUser = {};          // id -> [{id, t}] em ordem cronológica
  var loaded = false;
  var lastLoad = 0;         // última vez que os dados foram baixados
  var inflight = 0;
  var period = "day";
  var authMode = "login";
  var authBusy = false;
  var d0 = new Date();
  var viewY = d0.getFullYear(), viewM = d0.getMonth(), selDay = null;

  /* ---------- utilidades (só textContent: nada de innerHTML) ---------- */
  function el(tag, cls, txt) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (txt !== undefined) e.textContent = txt;
    return e;
  }
  function initial(name) {
    var c = Array.from(name || "")[0];
    return c ? c.toUpperCase() : "☕";
  }
  function setAvatar(box, name, url, blank) {
    box.textContent = "";
    if (url) { var im = document.createElement("img"); im.alt = ""; im.src = url; box.appendChild(im); }
    else box.textContent = blank ? "" : initial(name);
  }
  function dayCount(list, t) {
    var d = new Date(t), rg = dayRange(d.getFullYear(), d.getMonth(), d.getDate());
    return list.filter(function (x) { return x.t >= rg[0] && x.t < rg[1]; }).length;
  }
  var mugEl = document.querySelector(".mug-img"), MUG_SRC = mugEl ? mugEl.getAttribute("src") : "img/caneca.png";
  function fillMug(host, name, url) {
    host.textContent = "";
    var ph = el("div", "mug-photo"); setAvatar(ph, name, url);
    var im = el("img", "mug-img"); im.alt = ""; im.src = MUG_SRC;
    host.appendChild(ph); host.appendChild(im);
  }
  function mugAvatar(name, url) { var h = el("div", "mugav"); fillMug(h, name, url); return h; }
  var stT1 = null, stT2 = null;
  function setStatus(t, ok) {
    var s = $("status");
    clearTimeout(stT1); clearTimeout(stT2);
    if (!t) { s.hidden = true; return; }
    s.textContent = t; s.className = ok ? "ok" : ""; s.style.opacity = "1"; s.hidden = false;
    var bad = true, vv = window.visualViewport;
    if (bad) s.className += " top";
    s.style.top = bad && vv ? (vv.offsetTop + 12) + "px" : "";
    stT1 = setTimeout(function () {
      s.style.opacity = "0";
      stT2 = setTimeout(function () { s.hidden = true; }, 700);
    }, 5000);
  }
  function startOf(p) {
    var d = new Date(); d.setHours(0, 0, 0, 0);
    if (p === "week") d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    if (p === "month") d.setDate(1);
    if (p === "year") d.setMonth(0, 1);
    return d.getTime();
  }
  function count(ts, p) { var s = startOf(p), n = 0; for (var i = 0; i < ts.length; i++) if (ts[i] >= s) n++; return n; }
  function fmt(t) { return new Date(t).toLocaleDateString("pt-BR"); }
  function lastTxt(ts) {
    if (!ts.length) return "sem registros";
    var d = new Date(ts[ts.length - 1]);
    var dm = d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
    var hm = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
    return "último: " + dm + " às " + hm;
  }
  function times(list) { return list.map(function (x) { return x.t; }); }
  function byT(a, b) { return a.t - b.t; }
  function nameOf(id) { return profiles[id] || (id === me ? "Você" : "Amigo"); }
  function myList() { return byUser[me] || (byUser[me] = []); }
  function dayRange(y, m, d) { return [new Date(y, m, d).getTime(), new Date(y, m, d + 1).getTime()]; }
  function errMsg(e) {
    var m = (e && e.message) || "";
    if (/Limite de/i.test(m)) return "Limite de " + DAILY_LIMIT + " xícaras por dia atingido.";
    if (e && (e.status === 401 || /JWT|expired/i.test(m))) return "Sua sessão expirou. Entre de novo.";
    if (e && e.status === 429) return "Muitas tentativas. Aguarde um pouco.";
    return "Não consegui salvar. Tente de novo.";
  }

  /* ---------- calendário ---------- */
  function calendar(ts, y, m, pick, prof) {
    var now = new Date();
    if (y === undefined) { y = now.getFullYear(); m = now.getMonth(); }
    var per = {};
    ts.forEach(function (t) { var d = new Date(t); if (d.getFullYear() === y && d.getMonth() === m) per[d.getDate()] = (per[d.getDate()] || 0) + 1; });
    var g = el("div", "cal" + (prof ? " prof" : ""));
    ["S", "T", "Q", "Q", "S", "S", "D"].forEach(function (l) { g.appendChild(el("div", "dow", l)); });
    var first = (new Date(y, m, 1).getDay() + 6) % 7, n = new Date(y, m + 1, 0).getDate();
    var endToday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
    for (var i = 0; i < first; i++) g.appendChild(el("div", "day off"));
    for (var d = 1; d <= n; d++) {
      var c = per[d] || 0, rg = dayRange(y, m, d), fut = rg[0] >= endToday;
      var isToday = y === now.getFullYear() && m === now.getMonth() && d === now.getDate();
      var cls = "day " + (fut ? "fut" : "past"), bean = false;
      if (isToday) cls += " stain";
      else if (!fut && c > 0) { cls += c >= 3 ? " b3" : c === 2 ? " b2" : " b1"; bean = true; }
      if (pick && !fut) cls += " pick";
      if (pick && selDay === rg[0]) cls += " sel";
      var cell = el("div", cls);
      if (pick && !fut) cell.dataset.d = String(d);
      if (bean) cell.setAttribute("aria-label", "Dia " + d + ": " + c + (c === 1 ? " xícara" : " xícaras"));
      else cell.textContent = d;
      g.appendChild(cell);
    }
    return g;
  }
  var rkView = null, rkDraws = [];   // mês único para todos os calendários do ranking
  function calCard(id, ts) {
    var nw = new Date(), v = rkView || (rkView = { y: nw.getFullYear(), m: nw.getMonth() });
    var hoje = el("button", "rk-hoje", "<retornar para hoje>"); hoje.type = "button";
    function all() { rkDraws.forEach(function (f) { f(); }); }
    var card = el("div", "cal-card"), nav = el("div", "calnav"), host = el("div", "");
    var prev = el("button", ""), next = el("button", "nx"), ttl = el("span", "");
    prev.type = "button"; next.type = "button";
    prev.setAttribute("aria-label", "Mês anterior"); next.setAttribute("aria-label", "Próximo mês");
    function draw() {
      ttl.textContent = MESES[v.m] + " " + v.y;
      host.textContent = ""; host.appendChild(calendar(ts, v.y, v.m, false, true));
      next.disabled = v.y === nw.getFullYear() && v.m === nw.getMonth();
      prev.disabled = v.y <= FIRST_YEAR && v.m <= 0;
      hoje.hidden = v.y === nw.getFullYear() && v.m === nw.getMonth();
    }
    prev.onclick = function () { v.m--; if (v.m < 0) { v.m = 11; v.y--; } all(); };
    next.onclick = function () { v.m++; if (v.m > 11) { v.m = 0; v.y++; } all(); };
    hoje.onclick = function () { v.y = nw.getFullYear(); v.m = nw.getMonth(); all(); };
    rkDraws.push(draw);
    nav.appendChild(prev); nav.appendChild(ttl); nav.appendChild(next);
    card.appendChild(nav); card.appendChild(host); card.appendChild(hoje); draw();
    return card;
  }
  function setVoltar() {
    var n = new Date(), du = $("dayundo"), ehHoje = false;
    if (selDay !== null) { var s0 = new Date(selDay); ehHoje = s0.getFullYear() === n.getFullYear() && s0.getMonth() === n.getMonth() && s0.getDate() === n.getDate(); }
    du.hidden = (selDay === null || ehHoje) && viewY === n.getFullYear() && viewM === n.getMonth();
    du.onclick = function () { var h = new Date(); viewY = h.getFullYear(); viewM = h.getMonth(); selDay = null; render(); };
  }
  function renderEdit() {
    var box = $("dayedit"); box.textContent = "";
    if (selDay === null) { box.hidden = true; setVoltar(); return; }
    box.hidden = false;
    var d = new Date(selDay), rg = dayRange(d.getFullYear(), d.getMonth(), d.getDate());
    var inDay = myList().filter(function (x) { return x.t >= rg[0] && x.t < rg[1]; });
    var minus = el("button", "", "−"), plus = el("button", "", "+");
    minus.setAttribute("aria-label", "Remover uma xícara");
    plus.setAttribute("aria-label", "Adicionar uma xícara");
    minus.onclick = function () { if (inDay.length) delCup(inDay[inDay.length - 1]); };
    plus.onclick = function () {
      var now = new Date();
      var same = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
      addCup(same ? Date.now() : new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12).getTime());
    };
    box.appendChild(el("div", "t", "Dia " + fmt(rg[0]) + " · xícaras registradas"));
    box.appendChild(minus); box.appendChild(el("div", "n", String(inDay.length))); box.appendChild(plus);
    setVoltar();
  }

  /* ---------- desenho da tela ---------- */
  function render() {
    if (!me) return;
    var mine = times(myList()), nw = new Date();
    $("me").textContent = nameOf(me);
    setAvatar($("av"), profiles[me], avatars[me], true);
    $("sw").textContent = count(mine, "week"); $("sm").textContent = count(mine, "month"); $("st").textContent = mine.length;
    $("undo").hidden = !mine.length;
    $("bigd").textContent = count(mine, "day");
    var mc = $("mycal"); mc.textContent = ""; mc.appendChild(calendar(mine, viewY, viewM, true, true));
    $("calttl").textContent = MESES[viewM] + " " + viewY;
    $("nextm").disabled = viewY === nw.getFullYear() && viewM === nw.getMonth();
    $("prevm").disabled = viewY <= FIRST_YEAR && viewM <= 0;
    renderEdit();

    var box = $("rank");
    rkDraws = [];
    if (!loaded) { box.className = "msg"; box.textContent = "Carregando…"; return; }
    var ids = Object.keys(profiles);
    if (ids.indexOf(me) < 0) ids.push(me);
    var list = ids.map(function (id) {
      var ts = times(byUser[id] || []);
      return { id: id, ts: ts, n: count(ts, period) };
    }).sort(function (a, b) { return b.n - a.n || (a.ts[0] || 9e15) - (b.ts[0] || 9e15); });
    box.className = ""; box.textContent = "";
    var max = Math.max(1, list[0].n), medals = ["data:image/png;base64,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", "data:image/png;base64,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", "data:image/png;base64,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"];
    list.forEach(function (u, i) {
      var row = el("div", "rk"), ln = el("div", "line");
      var pos = el("div", "pos", i < 3 ? "" : String(i + 1));
      if (i < 3) { var md = el("img", "medal"); md.src = medals[i]; md.alt = (i + 1) + "º lugar"; pos.appendChild(md); }
      ln.appendChild(pos);
      ln.appendChild(mugAvatar(profiles[u.id], avatars[u.id]));
      var info = el("div", "info");
      var nm = el("b", "", nameOf(u.id)); if (u.id === me) nm.appendChild(el("span", "you", " (você)")); info.appendChild(nm);
      info.appendChild(el("small", "", lastTxt(u.ts)));
      ln.appendChild(info); ln.appendChild(el("div", "cnt", String(u.n)));
      row.appendChild(ln);
      if (period === "month") row.appendChild(calCard(u.id, u.ts));
      else { var tr = el("div", "track"), f = el("div", "fill"); f.style.width = (u.n / max * 100) + "%"; tr.appendChild(f); row.appendChild(tr); }
      box.appendChild(row);
    });
  }

  /* ---------- dados ---------- */
  async function loadAll() {
    if (!sb || !me) return;
    try {
      var rows = [], from = 0, size = 1000;
      for (;;) {   // o Supabase devolve no máximo 1000 linhas por pedido
        var r = await sb.from("cups").select("id,user_id,drunk_at").gte("drunk_at", FIRST_ISO)
          .order("drunk_at", { ascending: true }).order("id", { ascending: true }).range(from, from + size - 1);
        if (r.error) throw r.error;
        rows = rows.concat(r.data);
        if (r.data.length < size) break;
        from += size;
      }
      var p = await sb.from("profiles").select("id,display_name,avatar");
      if (p.error) throw p.error;
      if (inflight > 0) return;          // há gravação em andamento: não sobrescrever
      var map = {}, avs = {}; p.data.forEach(function (x) { map[x.id] = x.display_name; if (x.avatar) avs[x.id] = x.avatar; });
      var bu = {};
      rows.forEach(function (x) { (bu[x.user_id] = bu[x.user_id] || []).push({ id: x.id, t: Date.parse(x.drunk_at) }); });
      profiles = map; avatars = avs; byUser = bu; loaded = true; lastLoad = Date.now();
      render();
    } catch (e) {
      if (e && (e.status === 401 || /JWT/i.test(e.message || ""))) { setStatus("Sua sessão expirou. Entre de novo."); sb.auth.signOut(); return; }
      if (!loaded) { var box = $("rank"); box.className = "msg"; box.textContent = "Não consegui carregar os dados."; }
      setStatus("Não consegui atualizar os dados.");
    }
  }
  async function addCup(t) {
    if (!sb || !me) return;
    var list = myList(), item = { id: null, t: t };
    if (dayCount(list, t) >= DAILY_LIMIT) { setStatus("Limite de " + DAILY_LIMIT + " xícaras por dia."); return; }
    list.push(item); list.sort(byT); render(); inflight++;
    var r = await sb.from("cups").insert({ drunk_at: new Date(t).toISOString() }).select("id").single();
    inflight--;
    if (r.error || !r.data) {
      var i = list.indexOf(item); if (i >= 0) list.splice(i, 1);
      render(); setStatus(errMsg(r.error));
    } else item.id = r.data.id;
  }
  async function delCup(item) {
    if (!sb || !me || !item) return;
    if (item.id === null) { setStatus("Aguarde um instante…"); return; }
    var list = myList(), i = list.indexOf(item); if (i < 0) return;
    list.splice(i, 1); render(); inflight++;
    var r = await sb.from("cups").delete().eq("id", item.id);
    inflight--;
    if (r.error) { list.push(item); list.sort(byT); render(); setStatus(errMsg(r.error)); }
  }

  /* ---------- entrar / criar conta / sair ---------- */
  function setErr(t) { var e = $("auth-err"); e.textContent = t || ""; e.hidden = !t; var az = /nome de usuário deve/.test(t || ""); e.style.background = az ? "var(--p3)" : ""; e.style.borderColor = az ? "var(--p3)" : "";
    clearTimeout(e._t); if (t) e._t = setTimeout(function () { e.hidden = true; }, 5000);
    var vv = window.visualViewport;
    if (vv) { e._pos = function () { e.style.top = (vv.offsetTop + 12) + "px"; }; e._pos(); if (!e._on) { e._on = true; vv.addEventListener("resize", function () { e._pos(); }); vv.addEventListener("scroll", function () { e._pos(); }); } } }
  function setEye(on) {
    $("f-pass").type = on ? "text" : "password";
    $("f-pass").classList.toggle("show", on);
    var b = $("eye"); b.setAttribute("aria-pressed", on ? "true" : "false"); b.setAttribute("aria-label", on ? "Ocultar senha" : "Mostrar senha");
  }
  function setMode(m) {
    authMode = m; setErr("");
    var su = m === "signup";
    document.querySelectorAll("[data-signup]").forEach(function (n) { n.hidden = !su; });
    $("auth-title").textContent = su ? "<criar conta>" : "<entrar>";
    $("auth-sub").textContent = su ? "Crie sua conta com o código de convite que você recebeu." : "Entre na sua conta.";
    $("auth-btn").textContent = su ? "<criar conta>" : "<entrar>";
    $("auth-ask").textContent = su ? "Já tem conta?" : "Ainda não tem conta?";
    $("auth-toggle").textContent = su ? "Entrar" : "Criar conta";
    $("f-pass").autocomplete = su ? "new-password" : "current-password";
    setEye(false);
  }
  async function onSubmit(e) {
    e.preventDefault();
    if (authBusy) return;
    setErr("");
    var email = $("f-email").value.trim(), pw = $("f-pass").value;
    if (!email || !pw) { setErr("Preencha o e-mail e a senha."); return; }
    var su = authMode === "signup", name = "", invite = "";
    if (su) {
      name = $("f-name").value.trim(); invite = $("f-invite").value.trim();
      var len = Array.from(name).length;
      if (len < 2 || len > 20) { setErr("O nome de usuário deve ter de 2 a 20 caracteres."); return; }
      if (pw.length < 8) { setErr("A senha deve ter pelo menos 8 caracteres."); return; }
      if (!invite) { setErr("Informe o código de convite."); return; }
    }
    authBusy = true; $("auth-btn").disabled = true;
    try {
      var r = su
        ? await sb.auth.signUp({ email: email, password: pw, options: { data: { display_name: name, invite: invite } } })
        : await sb.auth.signInWithPassword({ email: email, password: pw });
      if (r.error) {
        if (r.error.status === 429) setErr("Muitas tentativas. Aguarde alguns minutos.");
        else setErr(su ? "Não foi possível criar a conta. Confira o código de convite, o nome de usuário e se o e-mail já não tem conta."
                       : "E-mail ou senha incorretos.");
      } else if (su && !r.data.session) {
        setMode("login"); setErr("Conta criada. Confirme pelo e-mail que enviamos e depois entre.");
      } else if (r.data.session) {
        $("f-pass").value = ""; $("f-invite").value = "";
        onSession(r.data.session);
      }
    } catch (x) { setErr("Sem conexão. Tente de novo."); }
    authBusy = false; $("auth-btn").disabled = false;
  }

  function showAuth() {
    document.body.classList.remove("pf", "cf"); document.body.classList.add("st"); $("v-auth").hidden = false; $("v-home").hidden = true; $("v-perfil").hidden = true; $("v-config").hidden = true; $("nav").hidden = true;
  }
  function route() {
    if (!me) return;
    var h = location.hash, v = h === "#perfil" ? "perfil" : h === "#config" ? "config" : h === "#receitas" ? "receitas" : "home";
    var nv = v === "config" ? "perfil" : v;
    $("v-auth").hidden = true; $("nav").hidden = false;
    $("v-home").hidden = v !== "home"; $("v-perfil").hidden = v !== "perfil"; $("v-config").hidden = v !== "config"; $("v-receitas").hidden = v !== "receitas";
    if (v === "receitas") loadRecipes();
    document.querySelectorAll("nav a").forEach(function (a) {
      if (a.getAttribute("href") === "#" + nv) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    });
    document.body.classList.toggle("pf", v === "perfil" || v === "receitas"); document.body.classList.toggle("st", v === "home"); document.body.classList.toggle("cf", v === "config");
    if (v === "config") fillConfig();
    window.scrollTo(0, 0);
  }
  function onSession(session) {
    if (session && session.user) {
      if (me === session.user.id) return;
      me = session.user.id; loaded = false; profiles = {}; avatars = {}; byUser = {};
      route(); render(); loadAll();
    } else {
      me = null; loaded = false; rcClear(); $("rc-list").textContent = ""; profiles = {}; avatars = {}; byUser = {}; selDay = null;
      ["f-name", "f-email", "f-pass", "f-invite"].forEach(function (id) { $(id).value = ""; });
      setMode("login");
      if (location.hash) history.replaceState(null, "", location.pathname + location.search);
      showAuth();
    }
  }

  /* ---------- receitas ---------- */
  var rcPic = null, rcX = 0, rcY = 0, rcKeep = null, rcEditing = null, rcBusy = false, rcReading = 0;
  function rcDraw() {
    if (!rcPic) return;
    var c = $("rc-cv"), x = c.getContext("2d"), k = Math.max(800 / rcPic.width, 800 / rcPic.height) * $("rc-z").value;
    var w = rcPic.width * k, h = rcPic.height * k, mx = (w - 800) / 2, my = (h - 800) / 2;
    rcX = Math.max(-mx, Math.min(mx, rcX)); rcY = Math.max(-my, Math.min(my, rcY));
    x.fillStyle = "#e8dcd0"; x.fillRect(0, 0, 800, 800);
    x.drawImage(rcPic, rcX - mx, rcY - my, w, h);
  }
  function rcSetPic(img) {
    rcPic = img; rcX = rcY = 0; $("rc-z").value = 1; $("rc-crop").hidden = !img; $("rc-file").value = "";
    $("rc-pick-txt").textContent = img ? "Trocar foto" : "Adicionar foto (opcional)";
    rcDraw();
  }
  function rcLoad(src, keep) {
    var n = ++rcReading, img = new Image();
    img.onload = function () { if (n === rcReading) { rcKeep = keep; rcSetPic(img); } };
    img.onerror = function () { setStatus("Não consegui abrir a imagem.", true); };
    img.src = src;
  }
  function rcClear() {
    rcReading++; rcEditing = null; rcKeep = null; $("rc-form").reset(); rcSetPic(null);
    $("rc-send").textContent = "<publicar>"; $("rc-cancel").hidden = true;
  }
  $("rc-file").addEventListener("change", function () {
    var f = this.files[0]; if (!f) return;
    if (!/^image\/(png|jpeg|webp)$/.test(f.type) || f.size > 8 * 1024 * 1024) { setStatus("Use uma imagem PNG, JPG ou WebP de até 8 MB.", true); return; }
    var fr = new FileReader(); fr.onload = function () { rcLoad(fr.result, null); }; fr.readAsDataURL(f);
  });
  $("rc-rm").addEventListener("click", function () { rcReading++; rcKeep = null; rcSetPic(null); });
  $("rc-z").addEventListener("input", function () { rcKeep = null; rcDraw(); });
  document.querySelectorAll(".rc-zoom button").forEach(function (b) {
    b.addEventListener("click", function () { $("rc-z").value = Number($("rc-z").value) + Number(b.dataset.z); rcKeep = null; rcDraw(); });
  });
  (function () {
    var c = $("rc-cv"), last = null;
    c.addEventListener("pointerdown", function (e) { last = [e.clientX, e.clientY]; c.setPointerCapture(e.pointerId); });
    c.addEventListener("pointermove", function (e) {
      if (!last) return;
      var k = 800 / c.clientWidth; rcX += (e.clientX - last[0]) * k; rcY += (e.clientY - last[1]) * k;
      last = [e.clientX, e.clientY]; rcKeep = null; rcDraw();
    });
    c.addEventListener("pointerup", function () { last = null; });
    c.addEventListener("pointercancel", function () { last = null; });
  })();
  $("rc-cancel").addEventListener("click", rcClear);
  function rcStartEdit(x) {
    rcClear(); rcEditing = x.id; $("rc-title").value = x.title; $("rc-text").value = x.body;
    if (x.image && x.image.indexOf("data:image/jpeg;base64,") === 0) rcLoad(x.image, x.image);
    $("rc-send").textContent = "<salvar>"; $("rc-cancel").hidden = false;
    $("rc-form").scrollIntoView({ behavior: "smooth" });
  }
  function rcButton(txt, fn) { var b = el("button", "link", txt); b.type = "button"; b.onclick = fn; return b; }
  async function loadRecipes() {
    var r = await sb.from("recipes").select("id,user_id,title,body,image,created_at").order("created_at", { ascending: false }).range(0, 29);
    var box = $("rc-list"); box.textContent = "";
    if (r.error) { box.textContent = "Não consegui carregar as receitas."; return; }
    if (!r.data.length) box.textContent = "Nenhuma receita ainda. Publique a primeira!";
    r.data.forEach(function (x) {
      var a = el("article", "rc"), head = el("div", "rc-head"), who = el("div", "rc-who"), menu = el("div", "rc-menu");
      head.appendChild(mugAvatar(profiles[x.user_id], avatars[x.user_id]));
      who.appendChild(el("h3", "", x.title));
      who.appendChild(el("small", "", nameOf(x.user_id) + " · " + fmt(x.created_at)));
      head.appendChild(who); a.appendChild(head); menu.hidden = true;
      if (x.user_id === me) {
        var p = el("button", "rc-edit"); p.type = "button"; p.setAttribute("aria-label", "Editar ou apagar receita");
        p.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M4 20l1-5L16 4l4 4L9 19zM14 6l4 4"/></svg>';
        var del = rcButton("apagar", async function () {
          if (del.textContent === "apagar") { del.textContent = "toque de novo para apagar"; return; }
          var res = await sb.from("recipes").delete().eq("id", x.id);
          if (res.error) { setStatus(errMsg(res.error), true); return; }
          if (rcEditing === x.id) rcClear();
          loadRecipes();
        });
        p.onclick = function () { menu.hidden = !menu.hidden; del.textContent = "apagar"; };
        menu.appendChild(rcButton("editar", function () { menu.hidden = true; rcStartEdit(x); }));
        menu.appendChild(del); head.appendChild(p); a.appendChild(menu);
      }
      if (x.image && x.image.indexOf("data:image/jpeg;base64,") === 0) {
        var i = el("img", "rc-img"); i.src = x.image; i.alt = "Foto de " + x.title; i.loading = "lazy"; a.appendChild(i);
      }
      var txt = el("p", "", x.body);
      if (x.image && x.image.indexOf("data:image/jpeg;base64,") === 0) {
        txt.hidden = true;
        var more = rcButton("ver receita ▾", function () {
          txt.hidden = !txt.hidden;
          more.textContent = txt.hidden ? "ver receita ▾" : "esconder receita ▴";
          more.setAttribute("aria-expanded", String(!txt.hidden));
        });
        more.setAttribute("aria-expanded", "false"); more.className = "link rc-more";
        a.appendChild(more);
      }
      a.appendChild(txt);
      box.appendChild(a);
    });
  }
  $("rc-form").addEventListener("submit", async function (e) {
    e.preventDefault();
    var t = $("rc-title").value.trim(), b = $("rc-text").value.trim();
    if (rcBusy) return;
    if (!t || !b) { setStatus("Preencha o nome e o preparo da receita.", true); return; }
    rcBusy = true; $("rc-send").disabled = true;
    var id = rcEditing, row = { title: t, body: b, image: rcPic ? (rcKeep || $("rc-cv").toDataURL("image/jpeg", 0.75)) : null };
    var r = id !== null ? await sb.from("recipes").update(row).eq("id", id) : await sb.from("recipes").insert(row);
    rcBusy = false; $("rc-send").disabled = false;
    if (r.error) { setStatus(errMsg(r.error), true); return; }
    rcClear(); setStatus(id !== null ? "Receita atualizada." : "Receita publicada.", true); loadRecipes();
  });

  /* ---------- configurações da conta ---------- */
  function fillConfig() {
    fillMug($("cfg-av"), profiles[me], avatars[me]);
    $("cfg-name").value = profiles[me] || "";
    $("rm-photo").hidden = !avatars[me];
    $("del-box").hidden = true; $("del-in").value = ""; $("del-go").disabled = true;
  }
  async function saveName() {
    var name = $("cfg-name").value.trim(), len = Array.from(name).length;
    if (len < 2 || len > 20) { setStatus("O nome de usuário deve ter de 2 a 20 caracteres.", true); return; }
    if (name === profiles[me]) { setStatus("Esse já é o seu nome.", true); return; }
    $("save-name").disabled = true;
    var r = await sb.from("profiles").update({ display_name: name }).eq("id", me);
    $("save-name").disabled = false;
    if (r.error) { setStatus(r.error.code === "23505" ? "Esse nome de usuário já está em uso." : errMsg(r.error)); return; }
    profiles[me] = name; render(); setStatus("Nome atualizado.", true);
  }
  function readPhoto(file) {
    return new Promise(function (resolve, reject) {
      if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 8 * 1024 * 1024) { reject(new Error("tipo")); return; }
      var fr = new FileReader();
      fr.onerror = function () { reject(new Error("leitura")); };
      fr.onload = function () {
        var img = new Image();
        img.onerror = function () { reject(new Error("imagem")); };
        img.onload = function () {
          var s = Math.min(img.width, img.height), c = document.createElement("canvas");
          c.width = c.height = 160;
          var x = c.getContext("2d");
          x.fillStyle = "#e8dcd0"; x.fillRect(0, 0, 160, 160);
          x.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, 160, 160);
          resolve(c.toDataURL("image/jpeg", 0.82));
        };
        img.src = fr.result;
      };
      fr.readAsDataURL(file);
    });
  }
  async function savePhoto(file) {
    var url;
    try { url = await readPhoto(file); } catch (e) { setStatus("Use uma imagem PNG, JPG ou WebP de até 8 MB."); return; }
    var r = await sb.from("profiles").update({ avatar: url }).eq("id", me);
    if (r.error) { setStatus(errMsg(r.error)); return; }
    avatars[me] = url; fillConfig(); render(); setStatus("Foto atualizada.", true);
  }
  async function removePhoto() {
    var r = await sb.from("profiles").update({ avatar: null }).eq("id", me);
    if (r.error) { setStatus(errMsg(r.error)); return; }
    delete avatars[me]; fillConfig(); render(); setStatus("Foto removida.", true);
  }
  async function deleteAccount() {
    $("del-go").disabled = true;
    var r = await sb.rpc("delete_my_account");
    if (r.error) { $("del-go").disabled = false; setStatus("Não consegui excluir a conta. Tente de novo."); return; }
    await sb.auth.signOut({ scope: "local" });
    setStatus("Conta excluída.", true);
  }

  /* ---------- eventos e partida ---------- */
  // animação do botão: 59 quadros em uma folha (10 colunas x 6 linhas); quadro 0 = xícara parada
  var spr = $("spr"), sprRaf = 0, SPR_N = 59, SPR_FPS = 16;
  function sprFrame(i) { spr.style.backgroundPosition = ((i % 10) * 100 / 9) + "% " + (Math.floor(i / 10) * 100 / 5) + "%"; }
  function sprPlay() {
    if (window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    cancelAnimationFrame(sprRaf);
    var t0 = performance.now();
    (function step(t) {
      var i = Math.floor((t - t0) * SPR_FPS / 1000);
      if (i >= SPR_N) { sprFrame(0); return; }
      sprFrame(i); sprRaf = requestAnimationFrame(step);
    })(t0);
  }
  $("add").onclick = function () { sprPlay(); addCup(Date.now()); };
  $("undo").onclick = function () { var l = myList(); if (l.length) delCup(l[l.length - 1]); };
  $("tabs").onclick = function (e) {
    var b = e.target.closest(".tab"); if (!b) return;
    period = b.dataset.p;
    document.querySelectorAll(".tab").forEach(function (t) { t.setAttribute("aria-selected", t === b ? "true" : "false"); });
    render();
  };
  $("mycal").onclick = function (e) {
    var c = e.target.closest(".day.pick"); if (!c) return;
    var t = new Date(viewY, viewM, +c.dataset.d).getTime();
    selDay = selDay === t ? null : t; render();
  };
  $("prevm").onclick = function () { if (viewY <= FIRST_YEAR && viewM <= 0) return; viewM--; if (viewM < 0) { viewM = 11; viewY--; } selDay = null; render(); };
  $("nextm").onclick = function () {
    var nw = new Date();
    if (viewY === nw.getFullYear() && viewM === nw.getMonth()) return;
    viewM++; if (viewM > 11) { viewM = 0; viewY++; } selDay = null; render();
  };
  $("auth-form").addEventListener("submit", onSubmit);
  $("auth-toggle").onclick = function () { setMode(authMode === "login" ? "signup" : "login"); };
  $("logout").onclick = function () { if (sb) sb.auth.signOut(); };
  $("eye").onclick = function () { setEye($("f-pass").type === "password"); };
  $("pick-photo").onclick = function () { $("file").click(); };
  $("file").onchange = function () { var f = this.files && this.files[0]; this.value = ""; if (f) savePhoto(f); };
  $("rm-photo").onclick = removePhoto;
  $("save-name").onclick = saveName;
  $("del-open").onclick = function () { $("del-box").hidden = false; $("del-in").focus(); };
  $("del-cancel").onclick = function () { $("del-box").hidden = true; $("del-in").value = ""; $("del-go").disabled = true; };
  $("del-in").oninput = function () { $("del-go").disabled = this.value.trim().toUpperCase() !== "EXCLUIR"; };
  $("del-go").onclick = deleteAccount;
  window.addEventListener("hashchange", route);
  document.addEventListener("visibilitychange", function () { if (!document.hidden && me && inflight === 0 && Date.now() - lastLoad > 60000) loadAll(); });
  setInterval(function () { if (me && !document.hidden && inflight === 0 && Date.now() - lastLoad > 110000) loadAll(); }, 120000);

  function fatal(msg) { showAuth(); $("auth-form").hidden = true; $("auth-sub").textContent = msg; $("auth-title").textContent = "Quase lá"; }

  (function boot() {
    var ok = CFG.SUPABASE_URL && CFG.SUPABASE_KEY && !/COLE-AQUI/.test(CFG.SUPABASE_URL + CFG.SUPABASE_KEY);
    if (!window.supabase || !window.supabase.createClient) { fatal("Faltou o arquivo supabase.js na pasta do site. Veja o passo 4 do LEIA-ME."); return; }
    if (!ok) { fatal("Falta preencher o arquivo config.js com os dados do seu projeto no Supabase."); return; }
    sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false }
    });
    setMode("login");
    sb.auth.onAuthStateChange(function (ev, session) { setTimeout(function () { onSession(session); }, 0); });
    sb.auth.getSession().then(function (r) { onSession(r.data && r.data.session); });
  })();
})();
