export function sessionTitle(prefix, title, created) {
  if (typeof title === 'string' && title.trim()) return title.trim().slice(0, 120);
  const date = new Date(created);
  const fields = [date.getMonth() + 1, date.getDate(), date.getHours(), date.getMinutes(), date.getSeconds()];
  return [prefix, date.getFullYear(), ...fields.map(value => String(value).padStart(2, '0'))].join('-');
}
