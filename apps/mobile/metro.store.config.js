// Metro config for jsCore store bundles (-PproductionBuild): no developer tools (metro.config.js, ADR-0025).
module.exports = require('./metro.config').createConfig('js', { store: true });
