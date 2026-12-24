/** Has the browser save a file the server holds: `href` is its address, `name` what it is called on the device. */
export function saveFile(href: string, name: string): void {
  const a = document.createElement('a');
  a.href = href;
  a.download = name;
  a.hidden = true;
  document.body.append(a);
  a.click();
  a.remove();
}
