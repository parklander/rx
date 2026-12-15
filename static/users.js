// User accounts: admins add people, change roles, reset passwords and turn accounts off (#users).
// Everyone can change their own password (#account).
const Users = (() => {
  const e = (x) => RX.esc(x == null ? "" : x);
  const ROLE_LABEL = { viewer: "Viewer", planner: "Planner", burn_boss: "Burn boss", admin: "Admin" };
  const ROLE_HELP = {
    viewer: "sees plans and maps",
    planner: "edits plans, records site visits",
    burn_boss: "planner, plus burn boss sign-offs",
    admin: "everything, including this page",
  };
  const ACTION = { created: "account created", edited: "details changed", password_reset: "password reset",
    password_changed: "password changed", deactivated: "turned off", reactivated: "turned back on" };
  const when = (t) => t ? new Date(t).toLocaleString("en-CA", { dateStyle: "medium", timeStyle: "short" }) : "never";
  const U = { list: [], roles: [], min: 10, me: null };

  // A readable random password: 4 groups of 4 letters and digits, no look-alike characters.
  function generate() {
    const abc = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const r = crypto.getRandomValues(new Uint32Array(16));
    return Array.from(r, (n) => abc[n % abc.length]).join("").match(/.{4}/g).join("-");
  }
  const pwField = (id, label) => `<div class="ff"><label class="flabel" for="${id}">${label}</label>
    <div class="pw-row"><input id="${id}" name="password" autocomplete="new-password" minlength="${U.min}" required spellcheck="false">
    <button type="button" class="btn small" data-gen="${id}">Generate</button></div>
    <span class="hint">At least ${U.min} characters. Give it to them in person or by phone, not by email.</span></div>`;
  const wireGen = (root) => root.querySelectorAll("[data-gen]").forEach((b) => (b.onclick = () => {
    const i = document.getElementById(b.dataset.gen); i.value = generate(); i.select();
  }));

  async function show() {
    if (!can("admin")) { view.innerHTML = `<div class="page"><h2>Users</h2><p>Only an admin can manage users.</p></div>`; return; }
    const r = await call(() => RX.api("/api/users"));
    Object.assign(U, { list: r.users, roles: r.roles, min: r.min_password, me: r.me });
    const active = U.list.filter((u) => u.active).length;
    view.innerHTML = `<div class="page">
      <div class="page-head"><h2>Users</h2><a class="btn small" href="#">‹ Burn program</a><button class="btn primary small" id="uadd">Add user</button></div>
      <p class="hint">${active} active account${active === 1 ? "" : "s"}. Roles: ${U.roles.map((k) => `<b>${ROLE_LABEL[k]}</b> ${ROLE_HELP[k]}`).join("; ")}.</p>
      <div id="uform"></div>
      <table class="grid users"><thead><tr><th>Name</th><th>Username</th><th>Role</th><th>Last signed in</th><th>Status</th><th></th></tr></thead>
        <tbody>${U.list.map((u) => `<tr class="${u.active ? "" : "inactive"}" data-id="${u.id}">
          <td><b>${e(u.display_name)}</b>${u.id === U.me ? ' <span class="hint">(you)</span>' : ""}</td><td>${e(u.username)}</td>
          <td>${ROLE_LABEL[u.role]}</td><td>${when(u.last_login_at)}</td><td>${u.active ? "Active" : "Turned off"}</td>
          <td class="acts"><button class="btn small" data-edit>Edit</button> <button class="btn small" data-pw>Reset password</button></td></tr>`).join("")}</tbody></table>
      <p class="hint">Accounts are turned off rather than deleted, so the names on past plan edits stay meaningful. Turning an account off or resetting its password signs that person out everywhere.</p></div>`;
    document.getElementById("uadd").onclick = () => addForm();
    view.querySelectorAll("[data-edit]").forEach((b) => (b.onclick = () => editForm(row(b))));
    view.querySelectorAll("[data-pw]").forEach((b) => (b.onclick = () => resetForm(row(b))));
  }
  const row = (b) => U.list.find((u) => u.id === +b.closest("tr").dataset.id);
  const roleSelect = (cur) => `<select id="u-role" name="role">${U.roles.map((k) => `<option value="${k}" ${k === cur ? "selected" : ""}>${ROLE_LABEL[k]}: ${ROLE_HELP[k]}</option>`).join("")}</select>`;
  function open(html) {
    const box = document.getElementById("uform"); box.innerHTML = html;
    const f = box.querySelector("form"); f.scrollIntoView({ behavior: "smooth", block: "nearest" });
    box.querySelector("[data-cancel]").onclick = () => (box.innerHTML = "");
    wireGen(box); return f;
  }

  function addForm() {
    const f = open(`<form class="card-form"><h3>Add user</h3><div class="ef">
      <div class="ff"><label class="flabel" for="u-name">Name</label><input id="u-name" name="display_name" required placeholder="e.g. Capt J. Smith"></div>
      <div class="ff"><label class="flabel" for="u-user">Username</label><input id="u-user" name="username" required autocapitalize="none" spellcheck="false" placeholder="e.g. jsmith"><span class="hint">What they type to sign in. Lower case, no spaces.</span></div>
      <div class="ff"><label class="flabel" for="u-role">Role</label>${roleSelect("planner")}</div>
      ${pwField("u-pw", "Starting password")}</div>
      <div class="row-actions"><button class="btn primary small">Add user</button><button type="button" class="btn small" data-cancel>Cancel</button></div></form>`);
    f.display_name.focus();
    f.display_name.oninput = () => { if (!f.username.dataset.touched) f.username.value = suggest(f.display_name.value); };
    f.username.oninput = () => (f.username.dataset.touched = 1);
    f.onsubmit = async (ev) => {
      ev.preventDefault();
      const body = { display_name: f.display_name.value.trim(), username: f.username.value.trim().toLowerCase(), role: f.role.value, password: f.password.value };
      await call(() => RX.api("/api/users", { method: "POST", body }));
      done(`${body.display_name} added. Username ${body.username}, password ${body.password}`);
    };
  }
  // "Capt J. Smith" -> "jsmith"
  function suggest(name) {
    const w = name.toLowerCase().replace(/[^a-z\s.'-]/g, "").split(/[\s.]+/).filter(Boolean)
      .filter((x) => !/^(capt|maj|lt|lcol|col|sgt|msgt|cpl|mcpl|pte|wo|mwo|cwo|mr|mrs|ms|dr)$/.test(x));
    if (!w.length) return "";
    return (w.length > 1 ? w[0][0] + w[w.length - 1] : w[0]).replace(/[^a-z]/g, "");
  }

  async function editForm(u) {
    const self = u.id === U.me;
    const f = open(`<form class="card-form"><h3>Edit ${e(u.display_name)}</h3><div class="ef">
      <div class="ff"><label class="flabel" for="u-name">Name</label><input id="u-name" name="display_name" value="${e(u.display_name)}" required></div>
      <div class="ff"><span class="flabel">Username</span><input value="${e(u.username)}" readonly><span class="hint">Usernames can't be changed. Add a new user if needed.</span></div>
      <div class="ff"><label class="flabel" for="u-role">Role</label>${roleSelect(u.role)}</div>
      <div class="ff"><span class="flabel">Status</span><label class="chipbox"><input type="checkbox" name="active" ${u.active ? "checked" : ""} ${self ? "disabled" : ""}><span>Active: can sign in</span></label>${self ? '<span class="hint">You can\'t turn off your own account.</span>' : ""}</div></div>
      <details class="uhist"><summary class="hint">History</summary><div id="u-hist" class="hint">Loading…</div></details>
      <div class="row-actions"><button class="btn primary small">Save</button><button type="button" class="btn small" data-cancel>Cancel</button></div></form>`);
    f.querySelector(".uhist").ontoggle = async (ev) => {
      if (!ev.target.open) return;
      const h = await call(() => RX.api(`/api/users/${u.id}/history`));
      document.getElementById("u-hist").innerHTML = h.length ? `<ul>${h.map((x) => `<li>${when(x.at)}: ${ACTION[x.action] || e(x.action)}${x.detail.role ? ` (${Array.isArray(x.detail.role) ? ROLE_LABEL[x.detail.role[0]] + " → " + ROLE_LABEL[x.detail.role[1]] : ROLE_LABEL[x.detail.role]})` : ""} by ${e(x.by_user)}</li>`).join("")}</ul>` : "No changes recorded since the Users page was added.";
    };
    f.onsubmit = async (ev) => {
      ev.preventDefault();
      const active = f.active.checked;
      if (u.active && !active && !confirm(`Turn off ${u.display_name}'s account? They are signed out and can't sign in until it's turned back on.`)) return;
      await call(() => RX.api(`/api/users/${u.id}`, { method: "PUT", body: { display_name: f.display_name.value.trim(), role: f.role.value, active } }));
      if (self && f.role.value !== "admin") { location.hash = ""; location.reload(); return; }
      done("Saved");
    };
  }

  function resetForm(u) {
    const f = open(`<form class="card-form"><h3>Reset password for ${e(u.display_name)}</h3>
      <p class="hint">${u.id === U.me ? "To change your own password, it's simpler to use Change password at the top of the page." : "They will be signed out everywhere and need the new password to sign back in."}</p>
      <div class="ef">${pwField("u-pw", "New password")}</div>
      <div class="row-actions"><button class="btn primary small">Set password</button><button type="button" class="btn small" data-cancel>Cancel</button></div></form>`);
    f.password.value = generate(); f.password.select();
    f.onsubmit = async (ev) => {
      ev.preventDefault();
      const pw = f.password.value;
      await call(() => RX.api(`/api/users/${u.id}/password`, { method: "POST", body: { password: pw } }));
      done(`New password for ${u.username}: ${pw}`);
    };
  }

  // Shows the result (with any password) until dismissed, so it can be copied; then reloads the list.
  async function done(msg) {
    await show();
    const box = document.getElementById("uform");
    box.innerHTML = `<div class="card-form done" role="status"><b>${e(msg)}</b>${/password/.test(msg) ? '<p class="hint">Copy the password now. It is not shown again.</p>' : ""}
      <div class="row-actions"><button class="btn small" id="udone">OK</button></div></div>`;
    document.getElementById("udone").onclick = () => (box.innerHTML = "");
  }

  // --- #account: edit your own profile (full name) & password -----------------------------
  function account() {
    const curName = (S.user && S.user.display_name) || "";
    view.innerHTML = `<div class="page narrow"><div class="page-head"><h2>Account &amp; profile</h2><a class="btn small" href="#">‹ Burn program</a></div>
      <form class="card-form" id="apf"><h3>Your profile</h3><div class="ef one">
      <div class="ff"><label class="flabel" for="a-name">Full name</label><input id="a-name" value="${e(curName)}" required placeholder="e.g. Rob Shearer"><span class="hint">Shown on map footers ("Prepared: …"), plan edits, and signatures.</span></div>
      <div class="ff"><span class="flabel">Username</span><input value="${e((S.user && S.user.username) || "")}" readonly></div></div>
      <div class="err" id="ap-err" role="alert"></div>
      <div class="row-actions"><button class="btn primary small">Save name</button></div></form>
      <form class="card-form" id="acf"><h3>Change password</h3><div class="ef one">
      <div class="ff"><label class="flabel" for="a-cur">Current password</label><input id="a-cur" type="password" autocomplete="current-password" required></div>
      <div class="ff"><label class="flabel" for="a-new">New password</label><input id="a-new" type="password" autocomplete="new-password" minlength="10" required><span class="hint">At least 10 characters.</span></div>
      <div class="ff"><label class="flabel" for="a-new2">New password again</label><input id="a-new2" type="password" autocomplete="new-password" required></div></div>
      <div class="err" id="a-err" role="alert"></div>
      <div class="row-actions"><button class="btn primary small">Change password</button></div></form></div>`;
    const pf = document.getElementById("apf"), perr = document.getElementById("ap-err");
    pf.onsubmit = async (ev) => {
      ev.preventDefault(); perr.textContent = "";
      const display_name = document.getElementById("a-name").value.trim();
      if (!display_name) { perr.textContent = "Enter your full name."; return; }
      try {
        const u = await RX.api("/api/me/profile", { method: "PUT", body: { display_name } });
        if (S.user) S.user.display_name = u.display_name;
        const who = document.getElementById("who");
        if (who && S.user) who.textContent = `${S.user.display_name} (${S.user.role})`;
      } catch (x) { perr.textContent = x.message; return; }
      toast("Profile name saved");
    };
    const f = document.getElementById("acf"), err = document.getElementById("a-err");
    f.onsubmit = async (ev) => {
      ev.preventDefault(); err.textContent = "";
      const [cur, a, b] = ["a-cur", "a-new", "a-new2"].map((id) => document.getElementById(id).value);
      if (a !== b) { err.textContent = "The two new passwords don't match."; return; }
      try { await RX.api("/api/me/password", { method: "POST", body: { current: cur, password: a } }); }
      catch (x) { err.textContent = x.message; return; }
      toast("Password changed"); location.hash = "";
    };
  }

  return { show, account, suggest, generate };
})();
