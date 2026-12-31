module.exports = {
  packagerConfig: {
    asar: true,
    executableName: 'ip-status-monitor',
    // 运行时由 main.js 复制到 userData/ping.db 作为初始模板库
    extraResource: ['ping.db'],
    ignore: [/^\/out($|\/)/, /^\/dist($|\/)/, /^\/\.workbuddy($|\/)/],
  },
  makers: [
    {
      name: '@electron-forge/maker-squirrel',
      config: {
        name: 'ip-status-monitor',
        setupExe: 'IPStatusMonitorSetup.exe',
      },
    },
    {
      name: '@electron-forge/maker-zip',
      platforms: ['win32'],
    },
  ],
};
