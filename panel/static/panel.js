const toggle = document.querySelector('#show-password');
toggle?.addEventListener('click', () => {
  const input = document.querySelector('#password');
  const show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  toggle.setAttribute('aria-pressed', String(show));
  toggle.title = show ? 'Ocultar contraseña' : 'Mostrar contraseña';
  toggle.setAttribute('aria-label', toggle.title);
});

document.querySelector('#page-picker')?.addEventListener('change', event => {
  location.assign(event.target.value);
});

const form = document.querySelector('#editor-form');
if (form) {
  let changed = false;
  form.addEventListener('input', () => {
    changed = true;
    document.querySelector('.save-status').textContent = 'Cambios pendientes de guardar';
  });
  form.addEventListener('invalid', event => {
    let region = event.target.closest('details');
    while (region) {
      region.open = true;
      region = region.parentElement.closest('details');
    }
  }, true);
  window.addEventListener('beforeunload', event => {
    if (changed) {
      event.preventDefault();
      event.returnValue = '';
    }
  });
  form.addEventListener('submit', event => {
    if (window.confirm('¿Guardar los cambios en los archivos de esta página?')) changed = false;
    else event.preventDefault();
  });
}
