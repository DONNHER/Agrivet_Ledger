const form = document.querySelector('form');
const input = document.querySelector('input');
const syncInput = document.querySelector('#sync');
const migration = document.querySelector('#migration');
const migrateInput = document.querySelector('#migrate');
const button = document.querySelector('button');
const cancel = document.querySelector('a');
const errorText = document.querySelector('[role="alert"]');

function showError(error) {
  errorText.hidden = false;
  errorText.textContent = error.message.replace(/^.*?Error invoking remote method.*?Error: /, '');
}

form.inert = true;
Promise.all([window.argivitDesktop.serverOrigin(), window.argivitDesktop.syncOrigin()]).then(([origin, syncOrigin]) => {
  input.value = origin ?? '';
  syncInput.value = syncOrigin ?? '';
  cancel.hidden = !origin;
  migration.hidden = !origin;
  form.inert = false;
  input.focus();
}).catch(showError);

migrateInput.addEventListener('change', () => {
  syncInput.disabled = migrateInput.checked;
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  button.disabled = true;
  button.textContent = 'Checking connection…';
  errorText.hidden = true;
  try {
    const desktop = window.argivitDesktop;
    const newOrigin = input.value.trim();
    let changed = false;
    if (migrateInput.checked) {
      changed = await desktop.migrateServer(newOrigin);
    } else {
      const origin = await desktop.serverOrigin();
      changed = origin !== newOrigin && await desktop.setServerOrigin(newOrigin);
      if (syncInput.value.trim()) await desktop.setSyncOrigin(syncInput.value.trim());
    }

    await desktop.localSignOut();
    if (changed) {
      for (const storage of [sessionStorage, localStorage]) {
        storage.removeItem('argivit_auth_token');
        storage.removeItem('argivit_pos_cashier_v1');
      }
    }
    location.assign('/');
  } catch (error) {
    showError(error);
  } finally {
    button.disabled = false;
    button.textContent = 'Save and connect';
  }
});
