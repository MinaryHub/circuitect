const { contextBridge } = require("electron");

contextBridge.exposeInMainWorld("circuitectDesktop", {
  platform: process.platform,
  arch: process.arch,
  isDesktop: true,
});
