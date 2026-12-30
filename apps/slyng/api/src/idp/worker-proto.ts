/**
 * `packages/proto/worker.proto` as protobuf.js JSON, so the build and the image
 * need no extra file. A test compares the two.
 */
export const WORKER_PROTO = {
	nested: {
		slyng: {
			nested: {
				worker: {
					nested: {
						v1: {
							nested: {
								Transfers: {
									methods: {
										Connect: {
											requestType: 'Report',
											requestStream: true,
											responseType: 'Wake',
											responseStream: true
										}
									}
								},
								Report: {
									oneofs: { _etaSeconds: { oneof: ['etaSeconds'] } },
									fields: {
										transferId: { type: 'string', id: 1 },
										status: { type: 'Status', id: 2 },
										progress: { type: 'uint32', id: 3 },
										etaSeconds: { type: 'uint32', id: 4, options: { proto3_optional: true } }
									}
								},
								Status: {
									values: { STATUS_UNSPECIFIED: 0, STATUS_WORKING: 1, STATUS_SETTLED: 2 }
								},
								Wake: { fields: {} }
							}
						}
					}
				}
			}
		}
	}
};
