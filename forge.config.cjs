module.exports = {
  packagerConfig: {
    asar: true,
    executableName: 'harness-workbench',
  },
  makers: [
    { name: '@electron-forge/maker-zip', platforms: ['darwin'] },
  ],
}
