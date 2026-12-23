// Zips the Windows build, with its files at the root of the zip. In Node rather than PowerShell,
// so it also works when the build is made on Linux.
import AdmZip from "adm-zip";

const out = "../nhcmod-out";
const zip = new AdmZip();
zip.addLocalFolder(`${out}/win`);
zip.writeZip(`${out}/nhcmod-win.zip`);
console.log(`Created ${out}/nhcmod-win.zip`);
