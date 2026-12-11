// Metro config for kmpCore store bundles (-PproductionBuild): no developer tools (metro.config.js, ADR-0025).
module.exports = require('./metro.config').createConfig('kmp', { store: true });
