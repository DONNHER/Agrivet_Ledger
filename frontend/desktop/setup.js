const form = document.querySelector('form');
const input = document.querySelector('input');
const syncInput = document.querySelector('#sync');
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
  form.inert = false;
  input.focus();
}).catch(showError);

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  button.disabled = true;
  button.textContent = 'Checking connection…';
  errorText.hidden = true;
  try {
    const origin = await window.argivitDesktop.serverOrigin();
    const changed = origin !== input.value.trim() && await window.argivitDesktop.setServerOrigin(input.value.trim());
    if (syncInput.value.trim()) await window.argivitDesktop.setSyncOrigin(syncInput.value.trim());
    await window.argivitDesktop.localSignOut();
    if (changed) {
      localStorage.removeItem('argivit_auth_token');
      localStorage.removeItem('argivit_pos_cashier_v1');
    }
    location.assign('/');
  } catch (error) {
    showError(error);
  } finally {
    button.disabled = false;
    button.textContent = 'Save and connect';
  }
});
