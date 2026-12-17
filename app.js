// IdeaHub – Frontend SPA (Retro Pixel Art Theme)
// Connected directly to the existing backend API without modifications.
(() => {
  const $app = document.getElementById('app');
  const state = { user: null, categories: [] };
  const CAT_LABEL = { Project: 'Project', Event: 'Event', Improvement: 'Improvement', Other: 'Other' };
  const STATUS_LABEL = { pending: 'Pending', approved: 'Approved', rejected: 'Rejected', archived: 'Archived' };

  // ---------- Utilities ----------
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtDate = (d) => d ? new Date(d.includes('T') ? d : d.replace(' ', 'T') + 'Z').toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
  const avatar = (url, name, cls = '') => url
    ? `<img class="avatar ${cls}" src="${esc(url)}" alt="" />`
    : `<span class="avatar ${cls}">${esc((name || '?').charAt(0).toUpperCase())}</span>`;
  const isAdmin = () => state.user?.role === 'admin';

  async function api(method, url, body) {
    const res = await fetch(url, {
      method, credentials: 'same-origin',
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'An error occurred.');
    return data;
  }

  let toastTimer;
  function toast(msg, isErr = false) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.className = 'toast show' + (isErr ? ' err' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.className = 'toast'), 3000);
  }

  const guard = (fn) => async (...a) => {
    try { await fn(...a); } catch (e) { toast(e.message, true); }
  };
  const go = (hash) => { if (location.hash === hash) render(); else location.hash = hash; };

  function formError(form, msg) {
    let el = form.querySelector('.error');
    if (!el) {
      el = document.createElement('div');
      el.className = 'error';
      form.appendChild(el);
    }
    el.textContent = msg;
  }

  // ---------- Topbar Navigation ----------
  function renderNav() {
    const r = location.hash || '#/';
    const link = (h, label, extraCls = '') => `<a href="${h}" class="${r === h ? 'active' : ''} ${extraCls}">${label}</a>`;
    let html = link('#/', 'Home');
    if (state.user) {
      html += link('#/propose', 'Propose') + link('#/my-ideas', 'My Ideas');
      if (isAdmin()) html += link('#/admin', 'Admin');
      html += link('#/profile', `${avatar(state.user.avatar_url, state.user.username).replace('class="avatar ', 'style="width:22px;height:22px;font-size:.65rem" class="avatar ')} ${esc(state.user.username)}`);
      html += `<button class="link" id="logoutBtn">Logout</button>`;
    } else {
      html += link('#/login', 'Login') + link('#/signup', 'Sign Up', 'signup-pill');
    }
    const nav = document.getElementById('nav');
    nav.innerHTML = html;
    nav.classList.remove('open');
    document.getElementById('logoutBtn')?.addEventListener('click', guard(async () => {
      await api('POST', '/api/auth/logout');
      state.user = null;
      toast('You have been logged out.');
      go('#/');
    }));
  }
  document.getElementById('menuBtn').addEventListener('click', () => document.getElementById('nav').classList.toggle('open'));

  // ---------- Components ----------
  function ideaCard(i, { showStatus = false } = {}) {
    const canVote = i.status === 'approved';
    return `
      <article class="card idea ${i.is_featured ? 'featured' : ''}">
        <button class="vote ${i.has_voted ? 'on' : ''}" data-vote="${i.id}" data-voted="${i.has_voted ? 1 : 0}" ${canVote ? '' : 'disabled'}
          title="${state.user ? (i.has_voted ? 'Remove vote' : 'Upvote') : 'Log in to vote'}">
          <span class="arrow">▲</span><b>${i.vote_count}</b>
        </button>
        <div class="idea-body">
          <a class="idea-title" href="#/idea/${i.id}">${esc(i.title)}</a>
          <div class="meta">
            ${i.is_featured ? '<span class="badge pin">★ FEATURED</span>' : ''}
            ${showStatus ? `<span class="badge ${i.status}">${STATUS_LABEL[i.status]}</span>` : ''}
            <span class="badge">${esc(CAT_LABEL[i.category] || i.category)}</span>
          </div>
          <p class="idea-desc">${esc(i.description)}</p>
          <div class="meta">
            <span class="author">${avatar(i.author_avatar, i.author_username)} ${esc(i.author_name || i.author_username)}</span>
            <span>· ${fmtDate(i.published_at || i.created_at)}</span>
            <span>· 💬 ${i.comment_count}</span>
          </div>
        </div>
      </article>`;
  }

  function bindVotes(root, after) {
    root.querySelectorAll('[data-vote]').forEach((b) => b.addEventListener('click', guard(async () => {
      if (!state.user) {
        toast('Log in to vote on ideas.', true);
        return go('#/login');
      }
      const voted = b.dataset.voted === '1';
      await api(voted ? 'DELETE' : 'POST', `/api/ideas/${b.dataset.vote}/vote`);
      after();
    })));
  }

  const categoryOptions = (selected = '', withAll = false) =>
    (withAll ? `<option value="">All Categories</option>` : '') +
    state.categories.map((c) => `<option value="${c}" ${c === selected ? 'selected' : ''}>${CAT_LABEL[c] || c}</option>`).join('');

  // ---------- 1. Home / Public Feed (#/) ----------
  const feedState = { search: '', category: '', sort: 'popular' };
  async function pageFeed() {
    $app.innerHTML = `
      <section class="hero">
        <h1>COMMUNITY IDEAS!</h1>
        <p>Your ideas can make a difference.</p>
        <p>Propose projects, events and improvements for the club.</p>
        <p>Vote and discuss with your community!</p>
      </section>
      <div class="toolbar">
        <input id="search" type="search" placeholder="Search community ideas..." value="${esc(feedState.search)}" />
        <select id="cat">${categoryOptions(feedState.category, true)}</select>
        <select id="sort">
          <option value="popular" ${feedState.sort === 'popular' ? 'selected' : ''}>Most Popular</option>
          <option value="recent" ${feedState.sort === 'recent' ? 'selected' : ''}>Most Recent</option>
        </select>
      </div>
      <div id="list" class="list"><div class="empty card">Loading ideas...</div></div>`;

    const load = guard(async () => {
      const qs = new URLSearchParams(feedState).toString();
      const { ideas } = await api('GET', `/api/ideas?${qs}`);
      const list = document.getElementById('list');
      if (!list) return;
      list.innerHTML = ideas.length
        ? ideas.map((i) => ideaCard(i)).join('')
        : `<div class="empty card">No published ideas match your search.</div>`;
      bindVotes(list, load);
    });

    let t;
    document.getElementById('search').addEventListener('input', (e) => {
      clearTimeout(t);
      t = setTimeout(() => { feedState.search = e.target.value.trim(); load(); }, 250);
    });
    document.getElementById('cat').addEventListener('change', (e) => { feedState.category = e.target.value; load(); });
    document.getElementById('sort').addEventListener('change', (e) => { feedState.sort = e.target.value; load(); });
    await load();
  }

  // ---------- 2. Idea Details & Discussion (#/idea/:id) ----------
  async function pageIdea(id) {
    const { idea: i, comments } = await api('GET', `/api/ideas/${id}`);
    const canInteract = i.status === 'approved';
    const mine = state.user && state.user.id === i.user_id;
    $app.innerHTML = `
      <p><a class="btn sm" href="#/">← Back to Feed</a></p>
      <article class="card">
        <div class="row">
          <button class="vote ${i.has_voted ? 'on' : ''}" data-vote="${i.id}" data-voted="${i.has_voted ? 1 : 0}" ${canInteract ? '' : 'disabled'}>
            <span class="arrow">▲</span><b>${i.vote_count}</b>
          </button>
          <div class="idea-body">
            <h1>${esc(i.title)}</h1>
            <div class="meta">
              ${i.is_featured ? '<span class="badge pin">★ FEATURED</span>' : ''}
              ${i.status !== 'approved' ? `<span class="badge ${i.status}">${STATUS_LABEL[i.status]}</span>` : ''}
              <span class="badge">${esc(CAT_LABEL[i.category] || i.category)}</span>
              <span class="author">${avatar(i.author_avatar, i.author_username)} ${esc(i.author_name || i.author_username)} (@${esc(i.author_username)})</span>
              <span>· Published ${fmtDate(i.published_at)}</span>
            </div>
          </div>
        </div>
        ${i.status === 'rejected' && i.rejection_reason ? `<div class="note"><b>Rejection Reason:</b> ${esc(i.rejection_reason)}</div>` : ''}
        ${!canInteract ? `<div class="info">This idea is not public. Voting and commenting are disabled.</div>` : ''}
        <p class="desc-full">${esc(i.description)}</p>
        ${mine && i.status !== 'archived' ? `<a class="btn sm primary" href="#/edit/${i.id}">Edit Idea</a>` : ''}
      </article>

      <h2>Discussion (${comments.length})</h2>
      <div class="card">
        <div id="comments">${comments.length ? comments.map((c) => `
          <div class="comment" data-cid="${c.id}">
            ${avatar(c.avatar_url, c.username)}
            <div style="flex:1;min-width:0">
              <div class="meta">
                <b style="color:var(--text)">${esc(c.full_name || c.username)}</b>
                <span>${fmtDate(c.created_at)}${c.updated_at !== c.created_at ? ' · edited' : ''}</span>
                <span class="spacer"></span>
                ${state.user?.id === c.user_id ? `<button class="btn sm" data-edit-c="${c.id}">Edit</button>` : ''}
                ${state.user && (state.user.id === c.user_id || isAdmin()) ? `<button class="btn sm danger" data-del-c="${c.id}">Delete</button>` : ''}
              </div>
              <p class="ctext">${esc(c.content)}</p>
            </div>
          </div>`).join('') : `<p class="sub" style="margin:0">No comments yet. Start the discussion!</p>`}
        </div>
        ${canInteract ? (state.user ? `
          <form id="cform" style="margin-top:16px">
            <textarea name="content" placeholder="Write a comment..." style="min-height:80px" required maxlength="2000"></textarea>
            <div class="actions"><button class="btn primary">Post Comment</button></div>
          </form>` : `<p class="info">Please <a href="#/login">Log In</a> to vote or join the discussion.</p>`) : ''}
      </div>`;

    const reload = () => pageIdea(id).catch((e) => toast(e.message, true));
    bindVotes($app, reload);
    document.getElementById('cform')?.addEventListener('submit', guard(async (e) => {
      e.preventDefault();
      await api('POST', `/api/ideas/${id}/comments`, { content: e.target.content.value });
      toast('Comment posted!');
      reload();
    }));
    $app.querySelectorAll('[data-del-c]').forEach((b) => b.addEventListener('click', guard(async () => {
      if (!confirm('Delete this comment?')) return;
      await api('DELETE', `/api/comments/${b.dataset.delC}`);
      toast('Comment deleted.');
      reload();
    })));
    $app.querySelectorAll('[data-edit-c]').forEach((b) => b.addEventListener('click', guard(async () => {
      const box = b.closest('.comment').querySelector('.ctext');
      const content = prompt('Edit your comment:', box.textContent);
      if (content === null) return;
      await api('PUT', `/api/comments/${b.dataset.editC}`, { content });
      toast('Comment updated.');
      reload();
    })));
  }

  // ---------- 3. Login (#/login) & Sign Up (#/signup) ----------
  function pageLogin() {
    if (state.user) return go('#/');
    $app.innerHTML = `
      <form class="card form narrow" id="f">
        <div class="form-header-bar"><h1>LOGIN</h1></div>
        <p class="sub">Sign in to your CSCC IdeaHub account.</p>
        <label for="login">Email or Username</label>
        <input id="login" name="login" required autocomplete="username" />
        <label for="password">Password</label>
        <input id="password" name="password" type="password" required autocomplete="current-password" />
        <div class="actions">
          <button class="btn primary" style="width:100%">Log In</button>
        </div>
        <p class="sub" style="margin-top:16px">New to IdeaHub? <a href="#/signup">Sign Up</a></p>
      </form>`;
    const f = document.getElementById('f');
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const { user } = await api('POST', '/api/auth/login', { login: f.login.value, password: f.password.value });
        state.user = user;
        toast(`Welcome back, ${user.username}!`);
        go('#/');
      } catch (err) { formError(f, err.message); }
    });
  }

  function pageSignup() {
    if (state.user) return go('#/');
    $app.innerHTML = `
      <form class="card form narrow" id="f">
        <div class="form-header-bar"><h1>SIGN UP</h1></div>
        <p class="sub">Join the CSCC community and share your ideas.</p>
        <label for="username">Username</label>
        <input id="username" name="username" required minlength="3" maxlength="30" autocomplete="username" />
        <label for="email">Email</label>
        <input id="email" name="email" type="email" required autocomplete="email" />
        <label for="password">Password (min 8 chars)</label>
        <input id="password" name="password" type="password" required minlength="8" autocomplete="new-password" />
        <div class="actions">
          <button class="btn primary" style="width:100%">Create Account</button>
        </div>
        <p class="sub" style="margin-top:16px">Already have an account? <a href="#/login">Log In</a></p>
      </form>`;
    const f = document.getElementById('f');
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const { user } = await api('POST', '/api/auth/register', { username: f.username.value, email: f.email.value, password: f.password.value });
        state.user = user;
        toast('Account created! Complete your profile.');
        go('#/profile');
      } catch (err) { formError(f, err.message); }
    });
  }

  // ---------- 4. Member Profile (#/profile) ----------
  function pageProfile() {
    const u = state.user;
    $app.innerHTML = `
      <h1>MY PROFILE</h1>
      <p class="sub">Member since ${fmtDate(u.created_at)} · Role: ${u.role === 'admin' ? 'Administrator' : 'Member'}</p>
      <form class="card form" id="f">
        <div class="row">
          ${avatar(u.avatar_url, u.username, 'lg')}
          <div style="flex:1;min-width:200px">
            <label for="avatar" style="margin-top:0">Avatar Image (Max 2 MB)</label>
            <input id="avatar" type="file" accept="image/png,image/jpeg,image/gif,image/webp" />
            ${u.avatar_url ? `<label style="font-family:var(--font-body);font-weight:600"><input type="checkbox" id="rm" style="width:auto"> Remove current avatar</label>` : ''}
          </div>
        </div>
        <label for="full_name">Full Name</label>
        <input id="full_name" name="full_name" maxlength="80" value="${esc(u.full_name)}" />
        <label for="username">Username</label>
        <input id="username" name="username" required minlength="3" maxlength="30" value="${esc(u.username)}" />
        <label>Email</label>
        <input value="${esc(u.email)}" disabled />
        <label for="bio">Bio</label>
        <textarea id="bio" name="bio" maxlength="500">${esc(u.bio)}</textarea>
        <div class="actions"><button class="btn primary">Save Profile</button></div>
      </form>`;
    const f = document.getElementById('f');
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const body = { full_name: f.full_name.value, username: f.username.value, bio: f.bio.value, remove_avatar: document.getElementById('rm')?.checked };
        const file = document.getElementById('avatar').files[0];
        if (file) {
          if (file.size > 2 * 1024 * 1024) throw new Error('Image must not exceed 2 MB.');
          body.avatar_data = await new Promise((res, rej) => {
            const r = new FileReader();
            r.onload = () => res(r.result);
            r.onerror = rej;
            r.readAsDataURL(file);
          });
        }
        const { user } = await api('PUT', '/api/profile', body);
        state.user = user;
        toast('Profile updated!');
        render();
      } catch (err) { formError(f, err.message); }
    });
  }

  // ---------- 5. My Ideas (#/my-ideas) ----------
  async function pageMyIdeas() {
    const { ideas } = await api('GET', '/api/my/ideas');
    $app.innerHTML = `
      <div class="row" style="margin-bottom:16px">
        <div>
          <h1>MY IDEAS</h1>
          <p class="sub" style="margin:0">Track the status of your club proposals.</p>
        </div>
        <span class="spacer"></span>
        <a class="btn primary" href="#/propose">+ Propose Idea</a>
      </div>
      <div class="list">${ideas.length ? ideas.map((i) => `
        <div class="card">
          <div class="row">
            <a class="idea-title" href="#/idea/${i.id}" style="margin:0">${esc(i.title)}</a>
            <span class="badge ${i.status}">${STATUS_LABEL[i.status]}</span>
            ${i.is_featured ? '<span class="badge pin">★ FEATURED</span>' : ''}
            <span class="spacer"></span>
            ${i.status !== 'archived' ? `<a class="btn sm" href="#/edit/${i.id}">${i.status === 'rejected' ? 'Edit & Resubmit' : 'Edit'}</a>` : ''}
            <button class="btn sm danger" data-withdraw="${i.id}">Withdraw</button>
          </div>
          <div class="meta" style="margin-top:8px">
            <span>${esc(CAT_LABEL[i.category] || i.category)}</span>
            <span>· Submitted ${fmtDate(i.created_at)}</span>
            ${i.published_at ? `<span>· Published ${fmtDate(i.published_at)}</span>` : ''}
            <span>· ▲ ${i.vote_count} votes</span>
            <span>· 💬 ${i.comment_count} comments</span>
          </div>
          ${i.status === 'rejected' ? `<div class="note"><b>Rejection Reason:</b> ${esc(i.rejection_reason)}</div>` : ''}
        </div>`).join('') : `<div class="empty card">You haven't proposed any ideas yet.</div>`}
      </div>`;
    $app.querySelectorAll('[data-withdraw]').forEach((b) => b.addEventListener('click', guard(async () => {
      if (!confirm('Permanently withdraw this idea? All votes and comments will be deleted.')) return;
      await api('DELETE', `/api/ideas/${b.dataset.withdraw}`);
      toast('Idea withdrawn.');
      pageMyIdeas();
    })));
  }

  // ---------- 6. Propose / Edit Idea (#/propose & #/edit/:id) ----------
  async function pageIdeaForm(id) {
    let idea = { title: '', description: '', category: state.categories[0] };
    if (id) idea = (await api('GET', `/api/ideas/${id}`)).idea;
    $app.innerHTML = `
      <h1>${id ? 'EDIT IDEA' : 'PROPOSE AN IDEA'}</h1>
      <p class="sub">${id ? '' : 'Your proposal will be reviewed by an administrator before going public.'}</p>
      ${id && idea.status === 'approved' ? `<div class="info">⚠️ This idea is already published. Editing it will return its status to <b>Pending</b> until re-approved.</div>` : ''}
      ${id && idea.status === 'rejected' ? `<div class="note"><b>Rejection Reason:</b> ${esc(idea.rejection_reason)}</div>` : ''}
      <form class="card form" id="f">
        <label for="title">Title</label>
        <input id="title" name="title" required minlength="3" maxlength="120" value="${esc(idea.title)}" />
        <label for="category">Category</label>
        <select id="category" name="category">${categoryOptions(idea.category)}</select>
        <label for="description">Description</label>
        <textarea id="description" name="description" required minlength="10" maxlength="5000">${esc(idea.description)}</textarea>
        <div class="actions">
          <button class="btn primary">${id ? 'Save & Resubmit' : 'Submit Idea'}</button>
          <a class="btn" href="${id ? '#/my-ideas' : '#/'}">Cancel</a>
        </div>
      </form>`;
    const f = document.getElementById('f');
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const body = { title: f.title.value, description: f.description.value, category: f.category.value };
        await api(id ? 'PUT' : 'POST', id ? `/api/ideas/${id}` : '/api/ideas', body);
        toast(id ? 'Idea resubmitted for review.' : 'Idea submitted! Pending admin approval.');
        go('#/my-ideas');
      } catch (err) { formError(f, err.message); }
    });
  }

  // ---------- 7. Admin Dashboard (#/admin) ----------
  const adminState = { tab: 'pending' };
  async function pageAdmin() {
    if (!isAdmin()) {
      $app.innerHTML = `<div class="empty card">⛔ Access Denied: Administrators only.</div>`;
      return;
    }
    const tabs = [['pending', 'Pending'], ['approved', 'Approved'], ['rejected', 'Rejected'], ['archived', 'Archived'], ['comments', 'Comments']];
    const isComments = adminState.tab === 'comments';
    const data = isComments ? await api('GET', '/api/admin/comments') : await api('GET', `/api/admin/ideas?status=${adminState.tab}`);
    const counts = isComments ? (await api('GET', '/api/admin/ideas?status=pending')).counts : data.counts;

    $app.innerHTML = `
      <h1>ADMIN DASHBOARD</h1>
      <p class="sub">Review community proposals and moderate discussions.</p>
      <div class="tabs">${tabs.map(([k, l]) => `<button data-tab="${k}" class="${adminState.tab === k ? 'active' : ''}">${l}${counts[k] != null ? ` (${counts[k]})` : ''}</button>`).join('')}</div>
      <div class="list" id="alist">${isComments ? adminComments(data.comments) : adminIdeas(data.ideas)}</div>`;

    $app.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => {
      adminState.tab = b.dataset.tab;
      pageAdmin().catch((e) => toast(e.message, true));
    }));

    const act = (sel, fn) => $app.querySelectorAll(sel).forEach((b) => b.addEventListener('click', guard(async () => {
      if (await fn(b) !== false) pageAdmin();
    })));
    act('[data-approve]', async (b) => { await api('POST', `/api/admin/ideas/${b.dataset.approve}/approve`); toast('Idea approved and published!'); });
    act('[data-reject]', async (b) => {
      const reason = prompt('Rejection reason (required, visible to the author):');
      if (reason === null) return false;
      await api('POST', `/api/admin/ideas/${b.dataset.reject}/reject`, { reason });
      toast('Idea rejected.');
    });
    act('[data-pin]', async (b) => {
      await api('POST', `/api/admin/ideas/${b.dataset.pin}/feature`, { featured: b.dataset.on !== '1' });
      toast(b.dataset.on === '1' ? 'Idea unpinned.' : 'Idea pinned to top!');
    });
    act('[data-archive]', async (b) => {
      if (!confirm('Archive this idea and remove it from the public feed?')) return false;
      await api('POST', `/api/admin/ideas/${b.dataset.archive}/archive`);
      toast('Idea archived.');
    });
    act('[data-delete]', async (b) => {
      if (!confirm('Permanently delete this idea?')) return false;
      await api('DELETE', `/api/ideas/${b.dataset.delete}`);
      toast('Idea deleted.');
    });
    act('[data-del-c]', async (b) => {
      if (!confirm('Delete this comment?')) return false;
      await api('DELETE', `/api/comments/${b.dataset.delC}`);
      toast('Comment deleted.');
    });
  }

  function adminIdeas(ideas) {
    if (!ideas.length) return `<div class="empty card">No ideas in this category.</div>`;
    return ideas.map((i) => `
      <div class="card">
        <div class="row">
          <a class="idea-title" href="#/idea/${i.id}" style="margin:0">${esc(i.title)}</a>
          <span class="badge ${i.status}">${STATUS_LABEL[i.status]}</span>
          ${i.is_featured ? '<span class="badge pin">★ FEATURED</span>' : ''}
        </div>
        <div class="meta">
          <span>By @${esc(i.author_username)}</span>
          <span>· ${esc(CAT_LABEL[i.category] || i.category)}</span>
          <span>· Updated ${fmtDate(i.updated_at)}</span>
          <span>· ▲ ${i.vote_count}</span>
          <span>· 💬 ${i.comment_count}</span>
        </div>
        <p class="desc-full" style="margin:10px 0">${esc(i.description)}</p>
        ${i.rejection_reason ? `<div class="note"><b>Rejection Reason:</b> ${esc(i.rejection_reason)}</div>` : ''}
        <div class="actions">
          ${i.status !== 'approved' ? `<button class="btn ok sm" data-approve="${i.id}">✔ Approve</button>` : ''}
          ${i.status === 'pending' || i.status === 'approved' ? `<button class="btn danger sm" data-reject="${i.id}">✖ Reject</button>` : ''}
          ${i.status === 'approved' ? `
            <button class="btn sm" data-pin="${i.id}" data-on="${i.is_featured ? 1 : 0}">${i.is_featured ? 'Unpin' : '★ Pin'}</button>
            <button class="btn sm" data-archive="${i.id}">Archive</button>` : ''}
          <button class="btn danger sm" data-delete="${i.id}">Delete</button>
        </div>
      </div>`).join('');
  }

  function adminComments(comments) {
    if (!comments.length) return `<div class="empty card">No comments found.</div>`;
    return comments.map((c) => `
      <div class="card">
        <div class="meta">
          <b style="color:var(--text)">@${esc(c.username)}</b>
          <span>on <a href="#/idea/${c.idea_id}">${esc(c.idea_title)}</a></span>
          <span>· ${fmtDate(c.created_at)}</span>
          <span class="spacer"></span>
          <button class="btn danger sm" data-del-c="${c.id}">Delete</button>
        </div>
        <p class="desc-full" style="margin:8px 0 0">${esc(c.content)}</p>
      </div>`).join('');
  }

  // ---------- Router ----------
  async function render() {
    renderNav();
    const h = location.hash.replace(/^#/, '') || '/';
    const needAuth = ['/profile', '/my-ideas', '/propose', '/admin'].includes(h) || h.startsWith('/edit/');
    if (needAuth && !state.user) {
      toast('Please log in to access this page.', true);
      return go('#/login');
    }
    window.scrollTo(0, 0);
    try {
      let m;
      if (h === '/') await pageFeed();
      else if ((m = h.match(/^\/idea\/(\d+)$/))) await pageIdea(m[1]);
      else if (h === '/login') pageLogin();
      else if (h === '/signup') pageSignup();
      else if (h === '/profile') pageProfile();
      else if (h === '/my-ideas') await pageMyIdeas();
      else if (h === '/propose') await pageIdeaForm();
      else if ((m = h.match(/^\/edit\/(\d+)$/))) await pageIdeaForm(m[1]);
      else if (h === '/admin') await pageAdmin();
      else $app.innerHTML = `<div class="empty card">404 · Page not found. <a href="#/">Back to Home</a></div>`;
    } catch (e) {
      $app.innerHTML = `<div class="empty card">⚠️ ${esc(e.message)}<br><br><a href="#/">Back to Home</a></div>`;
    }
  }

  window.addEventListener('hashchange', render);
  (async () => {
    try {
      const [me, cats] = await Promise.all([api('GET', '/api/auth/me'), api('GET', '/api/categories')]);
      state.user = me.user;
      state.categories = cats.categories;
    } catch (e) {
      toast('Unable to connect to the server.', true);
    }
    render();
  })();
})();