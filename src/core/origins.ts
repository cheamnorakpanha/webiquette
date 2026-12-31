import { fetchRobots, openPolicy, type FetchRobotsOptions, type RobotsPolicy } from './robots';

/**
 * robots.txt rules per origin. A robots.txt speaks only for the scheme, host
 * and port it was served from (RFC 9309 §2.3), so `www.example.com` and
 * `example.com`, or two ports of one host, are looked up separately.
 */
export class RobotsCache {
  private readonly policies = new Map<string, RobotsPolicy>();
  private readonly loading = new Map<string, Promise<RobotsPolicy>>();

  constructor(private readonly options: FetchRobotsOptions) {}

  add(origin: string, policy: RobotsPolicy): void {
    this.policies.set(origin, policy);
  }

  /** The policy for this URL's origin if it has been read already. */
  known(url: string): RobotsPolicy | undefined {
    return this.policies.get(new URL(url).origin);
  }

  /** Read (once) the policy for this URL's origin. A host that cannot be reached counts as disallowed. */
  get(url: string): Promise<RobotsPolicy> {
    const { origin } = new URL(url);
    const known = this.policies.get(origin);
    if (known) return Promise.resolve(known);

    let pending = this.loading.get(origin);
    if (!pending) {
      pending = fetchRobots(origin, this.options)
        .catch(() => openPolicy('unavailable', { robotsUrl: `${origin}/robots.txt`, httpStatus: null }))
        .then((policy) => {
          this.loading.delete(origin);
          // A cancelled lookup says nothing about the site.
          if (!this.options.signal?.aborted) this.policies.set(origin, policy);
          return policy;
        });
      this.loading.set(origin, pending);
    }
    return pending;
  }
}
