// ═══════════════════════════════════════════════════════════
// SETTINGS › USERS — the people, their roles and invites (split out of settings.js)
// ═══════════════════════════════════════════════════════════
import { state } from './app.js?v=20270101205435';
import { supabase } from './api.js?v=20270101205435';
import { esc, jsArg } from './utils.js?v=20270101205435';
import { currentUser, loadAllUsers, updateUserRole, updateUserName, updateUserTagColor, updateUserPhoto, deleteUser, TAG_PALETTE } from './auth.js?v=20270101205435';
import { renderExternalAccessSettings, loadExternalAccess } from './external-access.js?v=20270101205435';
import { checked } from './write-safety.js?v=20270101205435';

export function renderUsersSettings(){
  let h = `<div class="settings-section">
    <h4>User Management</h4>
    <p style="font-size:11px;color:var(--text-muted);margin-bottom:12px">Manage who can access the CRM and what they can see.</p>
    <div id="users-list-container"><div style="text-align:center;padding:20px;color:var(--text-muted);font-size:12px">Loading users...</div></div>
    <p style="font-size:11px;color:var(--text-muted);margin-top:16px;padding-top:12px;border-top:1px solid var(--border)">Users are added automatically on first Google sign-in (as Employee, unless invited below with another role). Change anyone's role above.</p>
  </div>
  <div class="settings-section">
    <h4>Invite someone</h4>
    <p style="font-size:11px;color:var(--text-muted);margin-bottom:10px">Set a new person's role <b>before</b> their first sign-in, so an SDR lands on the Cold Calling tab and never sees the rest of the CRM. For a company (@theheadlinetheory.com) account. An SDR on a personal Gmail goes in <b>Approved Gmail accounts</b> below.</p>
    <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
      <input id="invite-email" type="email" placeholder="name@theheadlinetheory.com" style="flex:1;min-width:220px;padding:6px 10px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:var(--font)">
      <select id="invite-role" style="padding:6px 8px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:var(--font)">
        <option value="sdr" selected>SDR (cold calling only)</option>
        <option value="employee">Employee</option>
        <option value="admin">Admin</option>
      </select>
      <button class="btn btn-primary" onclick="inviteUser()" style="font-size:12px">Invite</button>
    </div>
    <div id="invites-list" style="margin-top:10px"></div>
  </div>` + renderExternalAccessSettings();
  setTimeout(()=>{ loadUsersIntoPanel(); loadInvites(); loadExternalAccess(); }, 50);
  return h;
}

let usersListCache = null;

/** The users as the panel last read them; read now when it has not. Also feeds the campaign assignment screen. */
export async function cachedUsers(){
  if(!usersListCache || usersListCache.length===0){
    try { usersListCache = await loadAllUsers(); } catch(e){}
  }
  return usersListCache || [];
}

export async function loadUsersIntoPanel(){
  const container = document.getElementById('users-list-container');
  if(!container) return;
  const users = await loadAllUsers();
  usersListCache = users;
  if(!container.parentElement) return;
  let h = '';
  if(users.length===0){
    h = '<div style="text-align:center;padding:20px;color:var(--text-muted);font-size:12px">No users found</div>';
  } else {
    for(const u of users){
      const isSelf = u.uid === currentUser.uid;
      const roleColor = u.role==='admin' ? '#059669' : u.role==='employee' ? '#f59e0b' : u.role==='sdr' ? '#7c3aed' : '#2563eb';
      const photoUrl = u.photoURL || '';
      h += `<div style="display:flex;align-items:flex-start;gap:10px;padding:10px;margin-bottom:6px;background:#f9fafb;border:1px solid var(--border);border-radius:8px">
        <div style="position:relative;flex-shrink:0">
          ${photoUrl
            ? `<img src="${esc(photoUrl)}" style="width:40px;height:40px;border-radius:50%;object-fit:cover;border:2px solid ${roleColor}">`
            : `<div style="width:40px;height:40px;border-radius:50%;background:${roleColor};display:flex;align-items:center;justify-content:center;color:#fff;font-weight:700;font-size:15px">${esc((u.name||u.email||'?')[0].toUpperCase())}</div>`}
          <label style="position:absolute;bottom:-3px;right:-3px;width:22px;height:22px;border-radius:50%;background:#059669;border:2px solid #fff;display:flex;align-items:center;justify-content:center;cursor:pointer;font-size:11px;color:#fff;box-shadow:0 1px 3px rgba(0,0,0,.2)" title="Change photo">
            <input type="file" accept="image/*" style="display:none" onchange="handleUserPhoto('${u.uid}',this)">
            &#9998;
          </label>
        </div>
        <div style="flex:1;min-width:0">
          <input type="text" value="${esc(u.name||'')}" placeholder="Enter name" onkeydown="if(event.key==='Enter')this.blur()" style="font-size:13px;font-weight:600;border:1px solid transparent;background:transparent;padding:2px 6px;border-radius:4px;font-family:var(--font);width:100%;box-sizing:border-box" onfocus="this.style.borderColor='var(--border)';this.style.background='#fff'" onblur="this.style.borderColor='transparent';this.style.background='transparent';saveUserName('${u.uid}',this.value)">${isSelf?' <span style="font-size:10px;color:var(--text-muted)">(you)</span>':''}
          <div style="font-size:11px;color:var(--text-muted);padding:2px 6px">${esc(u.email||'')}</div>
        </div>
        <div style="display:flex;flex-direction:column;gap:4px;align-items:flex-end;flex-shrink:0">
          <div style="display:flex;gap:6px;align-items:center">
            <select onchange="changeUserRole('${u.uid}',this.value)" style="padding:4px 8px;border:1px solid var(--border);border-radius:4px;font-size:11px;font-family:var(--font)"${isSelf?' disabled':''}>
              <option value="admin"${u.role==='admin'?' selected':''}>Admin</option>
              <option value="employee"${u.role==='employee'?' selected':''}>Employee</option>
              <option value="sdr"${u.role==='sdr'?' selected':''}>SDR (cold calling only)</option>
            </select>
          </div>
          <div style="display:flex;gap:3px;align-items:center">
            <span style="font-size:9px;color:var(--text-muted);margin-right:2px">Tag:</span>
            ${TAG_PALETTE.map(c => `<button onclick="saveUserTagColor('${u.uid}','${c}')" style="width:16px;height:16px;border-radius:50%;border:2px solid ${(u.tagColor||TAG_PALETTE[0])===c?'#111':'transparent'};background:${c};cursor:pointer;padding:0;flex-shrink:0" title="${c}"></button>`).join('')}
          </div>
          ${!isSelf?`<button onclick="handleDeleteUser(${jsArg(u.uid)},${jsArg(u.name||u.email||'')})" style="font-size:10px;color:#ef4444;background:none;border:none;cursor:pointer;padding:2px 6px;font-family:var(--font)">Remove</button>`:''}
        </div>
      </div>`;
    }
  }
  container.innerHTML = h;
}

// ─── Role invites (role_invites, read by the handle_new_user sign-up trigger) ───
const ROLE_LABEL = { sdr: 'SDR', employee: 'Employee', admin: 'Admin' };
async function loadInvites(){
  const el = document.getElementById('invites-list');
  if(!el) return;
  const [{ data, error }, users] = await Promise.all([
    supabase.from('role_invites').select('email,role,created_at').order('created_at', { ascending: false }),
    usersListCache ? Promise.resolve(usersListCache) : loadAllUsers(),
  ]);
  if(error){ el.innerHTML = `<div style="font-size:11px;color:#dc2626">Couldn't load invites: ${esc(error.message)}</div>`; return; }
  const signedUp = new Set((users||[]).map(u => (u.email||'').toLowerCase()));
  const pending = (data||[]).filter(i => !signedUp.has(i.email));
  el.innerHTML = pending.length
    ? `<div style="font-size:11px;font-weight:700;color:var(--text-muted);margin-bottom:4px">Waiting for first sign-in</div>` + pending.map(i => `<div style="display:flex;justify-content:space-between;align-items:center;padding:5px 8px;border:1px solid var(--border);border-radius:6px;margin-bottom:4px;font-size:12px">
        <span>${esc(i.email)} · <b>${esc(ROLE_LABEL[i.role]||i.role)}</b></span>
        <button onclick="removeInvite(${jsArg(i.email)})" style="background:none;border:none;color:#dc2626;cursor:pointer;font-size:11px">Remove</button></div>`).join('')
    : '';
}
async function inviteUser(){
  const email = (document.getElementById('invite-email')?.value || '').trim().toLowerCase();
  const role = document.getElementById('invite-role')?.value || 'sdr';
  if(!/^[^@\s]+@theheadlinetheory\.com$/.test(email)){ alert('Use their @theheadlinetheory.com address here. For an SDR\u2019s personal Gmail, use "Approved Gmail accounts" below.'); return; }
  // Already signed in once: the invite would never be read, so change their role directly.
  const users = usersListCache || await loadAllUsers();
  const existing = users.find(u => (u.email||'').toLowerCase() === email);
  try {
    if(existing){
      await updateUserRole(existing.uid, role);
      alert(`${email} already has a CRM account, so their role is now ${ROLE_LABEL[role]}. They see it on their next page load.`);
      loadUsersIntoPanel();
    } else {
      const { error } = await supabase.from('role_invites').upsert({ email, role }, { onConflict: 'email' });
      if(error) throw error;
    }
    const input = document.getElementById('invite-email'); if(input) input.value = '';
    loadInvites();
  } catch(e){ alert('Invite failed: ' + e.message); }
}
async function removeInvite(email){
  const { error } = await checked(supabase.from('role_invites').delete().eq('email', email), 'email');
  if(error) alert('Could not remove: ' + error.message);
  loadInvites();
}
window.inviteUser = inviteUser;
window.removeInvite = removeInvite;

async function changeUserRole(uid, role){
  try { await updateUserRole(uid, role); loadUsersIntoPanel(); }
  catch(e){ alert('Failed to update role: '+e.message); loadUsersIntoPanel(); }
}
async function saveUserName(uid, name){
  const trimmed = name.trim();
  if(!trimmed) return;
  const cached = usersListCache && usersListCache.find(u => u.uid === uid);
  if(cached && cached.name === trimmed) return;
  try {
    await updateUserName(uid, trimmed);
    if(cached) cached.name = trimmed;
    state.assignableUsers = [];
  } catch(e){ alert('Failed to update name: '+e.message); }
}
async function saveUserTagColor(uid, color){
  try {
    await updateUserTagColor(uid, color);
    const cached = usersListCache && usersListCache.find(u => u.uid === uid);
    if(cached) cached.tagColor = color;
    state.assignableUsers = [];
    loadUsersIntoPanel();
  } catch(e){ alert('Failed to update tag color: '+e.message); }
}
async function handleDeleteUser(uid, name){
  if(!confirm('Remove "'+name+'" from the CRM? This deletes their profile and revokes their admin/employee role. If they still have a company Google account they will return as a basic Employee on next sign-in — to fully offboard, disable their Google Workspace account.')) return;
  try {
    await deleteUser(uid);
    loadUsersIntoPanel();
    state.assignableUsers = [];
  } catch(e){ alert('Failed to remove user: '+e.message); }
}
async function handleUserPhoto(uid, input){
  const file = input.files && input.files[0];
  if(!file) return;
  const img = new Image();
  img.onload = async function(){
    const canvas = document.createElement('canvas');
    const MAX = 128;
    let w = img.width, h = img.height;
    if(w > h){ h = Math.round(h * MAX / w); w = MAX; }
    else { w = Math.round(w * MAX / h); h = MAX; }
    canvas.width = w; canvas.height = h;
    canvas.getContext('2d').drawImage(img, 0, 0, w, h);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
    try {
      await updateUserPhoto(uid, dataUrl);
      loadUsersIntoPanel();
    } catch(e){ alert('Failed to save photo: '+e.message); }
  };
  img.src = URL.createObjectURL(file);
}
window.saveUserName = saveUserName;
window.saveUserTagColor = saveUserTagColor;
window.handleDeleteUser = handleDeleteUser;
window.handleUserPhoto = handleUserPhoto;

window.changeUserRole = changeUserRole;
