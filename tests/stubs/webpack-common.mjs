// Minimal stand-ins for the Vencord/Discord modules that search.ts imports, so
// the search engine can be exercised in plain Node without Discord running.

export const __mock = {
    /** queue of responses, consumed in order; each entry is a RawSearchResponse */
    responses: [],
    /** every url search.ts asked for, in order */
    requests: [],
    channels: new Map(),
    users: new Map(),
    currentUser: { id: "1", username: "me", globalName: "Me", avatar: null },
    reset() {
        this.responses = [];
        this.requests = [];
        this.channels = new Map();
        this.users = new Map();
    }
};

export const RestAPI = {
    async get({ url }) {
        __mock.requests.push(url);
        const next = __mock.responses.shift();
        if (!next) return { body: { total_results: 0, messages: [] } };
        if (next.__throw) throw next.__throw;
        return { body: next };
    },
    async post() { throw new Error("not used"); },
    async put() { throw new Error("not used"); },
    async patch() { throw new Error("not used"); },
    async del() { throw new Error("not used"); }
};

export const ChannelStore = {
    getChannel: id => __mock.channels.get(id)
};

export const UserStore = {
    getUser: id => __mock.users.get(id),
    getCurrentUser: () => __mock.currentUser
};

const DISCORD_EPOCH = 1420070400000n;

export const SnowflakeUtils = {
    fromTimestamp: ts => String((BigInt(Math.floor(ts)) - DISCORD_EPOCH) << 22n),
    extractTimestamp: id => Number((BigInt(id) >> 22n) + DISCORD_EPOCH)
};
