export const systemClock = {
    now() {
        return Date.now();
    },
    setTimeout(fn, ms) {
        return setTimeout(fn, ms);
    },
    clearTimeout(handle) {
        clearTimeout(handle);
    },
};
//# sourceMappingURL=domain.js.map