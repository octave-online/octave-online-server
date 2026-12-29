/*
 * Copyright © 2019, Octave Online LLC
 *
 * This file is part of Octave Online Server.
 *
 * Octave Online Server is free software: you can redistribute it and/or
 * modify it under the terms of the GNU Affero General Public License as
 * published by the Free Software Foundation, either version 3 of the License,
 * or (at your option) any later version.
 *
 * Octave Online Server is distributed in the hope that it will be useful, but
 * WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY
 * or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU Affero General Public
 * License for more details.
 *
 * You should have received a copy of the GNU Affero General Public License
 * along with Octave Online Server.  If not, see
 * <https://www.gnu.org/licenses/>.
 */

"use strict";

const http = require("http");
const path = require("path");
const util = require("util");

const { AutoscalersClient, InstanceGroupManagersClient } = require("@google-cloud/compute");
const { Storage } = require("@google-cloud/storage");
const { ErrorReporting } = require("@google-cloud/error-reporting");
const { Logging } = require("@google-cloud/logging");
const { MetricServiceClient } = require("@google-cloud/monitoring");
const gcpMetadata = require("gcp-metadata");

const config = require("../config");
const gitarchive = require("../gitarchive");
const getHostname = require("../hostname");
const logger = require("../logger");

const log = logger("gcp");

///// Autoscaler /////

let _autoscalerClient = null;

function getAutoscalerClient() {
	if (!_autoscalerClient) {
		if (config.gcp.credentials) {
			_autoscalerClient = new AutoscalersClient({
				projectId: config.gcp.credentials.project_id,
				credentials: config.gcp.credentials
			});
		} else {
			_autoscalerClient = new AutoscalersClient();
		}
	}
	return _autoscalerClient;
}

async function getRecommendedSize(log) {
	const client = getAutoscalerClient();
	const [result] = await client.get({
		autoscaler: config.gcp.instance_group_name,
		project: config.gcp.project_id,
		zone: config.gcp.zone,
	});
	log("Recommended size:", result.recommendedSize);
	return result.recommendedSize;
}

///// InstanceGroupManager /////

let _migClient = null;

function getMigClient() {
	if (!_migClient) {
		if (config.gcp.credentials) {
			_migClient = new InstanceGroupManagersClient({
				projectId: config.gcp.credentials.project_id,
				credentials: config.gcp.credentials
			});
		} else {
			_migClient = new InstanceGroupManagersClient();
		}
	}
	return _migClient;
}

async function getTargetSize(log) {
	const client = getMigClient();
	const [result] = await client.get({
		instanceGroupManager: config.gcp.instance_group_name,
		project: config.gcp.project_id,
		zone: config.gcp.zone,
	});
	log("Target size:", result.targetSize);
	return result.targetSize;
}

async function getAutoscalerInfo(log) {
	const [ recommendedSize, targetSize ] = await Promise.all([
		getRecommendedSize(log),
		getTargetSize(log)
	]);
	return {
		recommendedSize,
		targetSize
	};
}

async function getSelfName(log) {
	const name = await gcpMetadata.instance("name");
	log("Self name:", name);
	return name;
}

async function removeSelfFromGroup(log) {
	const selfName = await getSelfName(log);
	const client = getMigClient();

	// "The URLs of one or more instances to abandon. This can be a full URL or a partial URL, such as zones/[ZONE]/instances/[INSTANCE_NAME]."
	const instanceUrl = `zones/${config.gcp.zone}/instances/${selfName}`;

	if (config.gcp.instance_group_removal_method === "abandon") {
		log("Abandoning self");
		const [result] = await client.abandonInstances({
			instanceGroupManager: config.gcp.instance_group_name,
			instanceGroupManagersAbandonInstancesRequestResource: {
				instances: [instanceUrl],
			},
			project: config.gcp.project_id,
			zone: config.gcp.zone,
		});
		log(result.latestResponse.error.errors);
		return result;
	} else if (config.gcp.instance_group_removal_method === "delete") {
		log("Deleting self");
		const [result] = await client.deleteInstances({
			instanceGroupManager: config.gcp.instance_group_name,
			instanceGroupManagersDeleteInstancesRequestResource: {
				instances: [instanceUrl],
			},
			project: config.gcp.project_id,
			zone: config.gcp.zone,
		});
		log(result.latestResponse.error.errors);
		return result;
	} else {
		throw new Error("Unknown removal method");
	}
}

///// Storage /////

let _storageClient = null;

function getStorageClient() {
	if (!_storageClient) {
		if (config.gcp.credentials) {
			_storageClient = new Storage({
				projectId: config.gcp.credentials.project_id,
				credentials: config.gcp.credentials
			});
		} else {
			_storageClient = new Storage();
		}
	}
	return _storageClient;
}

async function downloadFile(log, bucketName, srcPath, destination) {
	const client = getStorageClient()
		.bucket(bucketName);
	await client.file(srcPath).download({ destination });
	log(`gs://${bucketName}/${srcPath} downloaded to ${destination}.`);
}

async function uploadRepoArchive(log, tld, name) {
	const needsArchive = await gitarchive.repoContainsRefs(tld, name);
	if (!needsArchive) {
		log(`Empty or nonexistant repo: ${tld}/${name}`);
		return;
	}
	const bucketName = config.gcp.archive_bucket;
	await doUploadRepo(log, tld, name, bucketName);
}

async function uploadRepoSnapshot(log, tld, name) {
	const bucketName = config.gcp.snapshots_bucket;
	const file = await doUploadRepo(log, tld, name, bucketName);
	return (await file.getSignedUrl({
		version: "v4",
		action: "read",
		expires: Date.now() + config.gcp.snapshots_duration,
	}))[0];
}

async function doUploadRepo(log, tld, name, bucketName) {
	const filename = gitarchive.generateFilename(name);
	const bucketPath = `zips/${tld}/${filename}`;
	log(`Streaming to gs://${bucketName}/${bucketPath}`);

	const file = getStorageClient()
		.bucket(bucketName)
		.file(bucketPath);
	const stream = file.createWriteStream({
		resumable: false,
	});
	await gitarchive.createRepoSnapshot(tld, name, stream);
	return file;
}

async function restoreRepoFromCloudStorage(log, tld, name, bucketName, bucketPath) {
	log(`Fetching gs://${bucketName}/${bucketPath}`);

	const file = getStorageClient()
		.bucket(bucketName)
		.file(bucketPath);
	const fileContents = (await file.download())[0];
	log("Zip file downloaded: # of bytes:", fileContents.length);
	const branchName = path.basename(bucketPath).replace(/:/g, "");
	await gitarchive.restoreRepoFromZipFile(log, tld, name, branchName, fileContents);
}

///// Error Reporting /////

let _errorClient = null;

function getErrorClient() {
	if (!_errorClient) {
		if (config.gcp.credentials) {
			_errorClient = new ErrorReporting({
				projectId: config.gcp.credentials.project_id,
				credentials: config.gcp.credentials
			});
		} else {
			_errorClient = new ErrorReporting();
		}
	}
	return _errorClient;
}

function reportError(label, message) {
	let client = getErrorClient();
	const errorEvent = client
		.event()
		.setMessage(message)
		.setUser(label);
	client.report(errorEvent, (e) => {
		if (e) {
			// eslint-disable-next-line no-console
			console.error("Could not report error:", e);
		}
	});
}

///// Logging /////

let _loggingClient = null;

function getLoggingClient() {
	if (!_loggingClient) {
		if (config.gcp.credentials) {
			_loggingClient = new Logging({
				projectId: config.gcp.credentials.project_id,
				credentials: config.gcp.credentials
			});
		} else {
			_loggingClient = new Logging();
		}
	}
	return _loggingClient;
}

function writeLog(level, label, args) {
	if (label.indexOf(":minor") !== -1) {
		return;
	}

	const client = getLoggingClient().log("oo-projects");
	const message = util.format(...args);
	const data = { label, message, objects: args };
	const entry = client.entry(data);
	client[level](entry).catch((e) => {
		// Not logged through the logger, since that would upload this failure too.
		// eslint-disable-next-line no-console
		console.error("Could not write GCP log:", e);
	});

	if (level === "error") {
		reportError(label, label + " " + message);
	}
}

///// Monitoring /////

let _monitoringClient = null;

function getMonitoringClient() {
	if (!_monitoringClient) {
		if (config.gcp.credentials) {
			_monitoringClient = new MetricServiceClient({
				projectId: config.gcp.credentials.project_id,
				credentials: config.gcp.credentials
			});
		} else {
			_monitoringClient = new MetricServiceClient();
		}
	}
	return _monitoringClient;
}

// TODO: Consider getting this from gcpMetadata?
async function getMetadataUrl(path) {
	return new Promise((resolve, reject) => {
		http.get("http://metadata.google.internal/computeMetadata/v1/" + path, {
			headers: { "Metadata-Flavor": "Google" },
		}, (res) => {
			let body = "";
			res.setEncoding("utf8");
			res.on("data", chunk => body += chunk);
			res.on("end", () => resolve(body));
		})
			.on("error", reject);
	});
}

// We need this in order to associate metrics from here with the GCE instance.
async function getGceInstanceMonitoredResourceLabels() {
	let project_id = await getMetadataUrl("project/project-id");
	let instance_id = await getMetadataUrl("instance/id");
	let zoneUri = await getMetadataUrl("instance/zone");
	let zone = /^projects\/\d+\/zones\/(.+)$/.exec(zoneUri)[1];
	return {
		project_id,
		instance_id,
		zone,
	};
}

let _cachedLabels;
async function getMonitoredResource() {
	if (config.gcp.metric_gce_instance && !_cachedLabels) {
		try {
			let labels = await getGceInstanceMonitoredResourceLabels();
			_cachedLabels = labels;
		} catch(e) {
			log.error("Not able to retrieve GCE metadata:", e);
		}
	}
	if (_cachedLabels) {
		return {
			type: "gce_instance",
			labels: _cachedLabels,
		};
	} else {
		return {
			type: "generic_task",
			labels: {
				project_id: config.gcp.project_id,
				location: config.gcp.metric_location,
				namespace: config.gcp.metric_namespace,
				job: getHostname(),
				task_id: process.pid,
			},
		};
	}
}

// "The Cloud Monitoring API requires that the end times of points written to a time series be at least 5 seconds apart."
// <https://cloud.google.com/monitoring/quotas#custom_metrics_quotas>
//
// To work around this limitation, we store metrics for ~5 seconds before uploading them. If multiple metrics are in the same window, the later one is used.
const metricStaging = {};

let _monitoredResourceInitialized = false;

function writeMetric(metricName, value) {
	const currentTimestamp = new Date().valueOf();

	if (!metricStaging[metricName]) {
		metricStaging[metricName] = {
			timestamp: 0,
		};
	}

	metricStaging[metricName].value = value;

	if (currentTimestamp - metricStaging[metricName].timestamp > 5500) {
		// Upload the next data point in 5500 milliseconds
		metricStaging[metricName].timestamp = currentTimestamp;
		setTimeout(() => {
			writeMetricTimeoutFn(metricName);
		}, 5500);
	}

	// Initialize the labels
	if (!_monitoredResourceInitialized) {
		_monitoredResourceInitialized = true;
		getMonitoredResource()
			.then((resource) => {
				log.info("Monitored resource:", resource.type, resource.labels);
			})
			.catch((e) => {
				log.error("Could not load monitored resource:", e);
			});
	}
}

function writeMetricTimeoutFn(metricName) {
	uploadMetrics(metricName)
		.then(({ value, resource }) => {
			log.debug("Uploaded metric:", resource.type, metricName, value);
		})
		.catch((e) => {
			log.error("Could not upload metric:", e);
		});
}

async function uploadMetrics(metricName) {
	const client = getMonitoringClient();
	const { value, timestamp } = metricStaging[metricName];
	const resource = await getMonitoredResource();

	const request = {
		name: client.projectPath(config.gcp.project_id),
		timeSeries: [
			{
				metric: {
					type: config.gcp.metric_prefix + metricName,
				},
				resource,
				points: [{
					interval: {
						endTime: {
							seconds: timestamp / 1000,
						},
					},
					value: {
						doubleValue: value,
					},
				}],
			},
		],
	};
	await client.createTimeSeries(request);

	return { value, resource };
}


module.exports = {
	getAutoscalerInfo,
	removeSelfFromGroup,
	downloadFile,
	uploadRepoArchive,
	uploadRepoSnapshot,
	restoreRepoFromCloudStorage,
	writeLog,
	writeMetric,
};
