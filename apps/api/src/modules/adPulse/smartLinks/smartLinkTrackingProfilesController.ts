import type { Request, Response } from 'express';
import { smartLinkTrackingProfilesService } from './smartLinkTrackingProfilesService';
import { getWorkspaceTenantScope } from '../workspace/workspaceScope';

export async function listTrackingProfiles(req: Request, res: Response): Promise<void> {
  res.json(await smartLinkTrackingProfilesService.listProfiles(getWorkspaceTenantScope(req)));
}

export async function createTrackingProfile(req: Request, res: Response): Promise<void> {
  res.status(201).json(await smartLinkTrackingProfilesService.createProfile(getWorkspaceTenantScope(req), req.body));
}

export async function getTrackingProfile(req: Request, res: Response): Promise<void> {
  res.json(await smartLinkTrackingProfilesService.getProfile(getWorkspaceTenantScope(req), req.params.profileId));
}

export async function updateTrackingProfile(req: Request, res: Response): Promise<void> {
  res.json(await smartLinkTrackingProfilesService.updateProfile(getWorkspaceTenantScope(req), req.params.profileId, req.body));
}

export async function deleteTrackingProfile(req: Request, res: Response): Promise<void> {
  res.json(await smartLinkTrackingProfilesService.deleteProfile(getWorkspaceTenantScope(req), req.params.profileId));
}

export async function createTrackingProviderConfig(req: Request, res: Response): Promise<void> {
  res.status(201).json(await smartLinkTrackingProfilesService.createProvider(getWorkspaceTenantScope(req), req.params.profileId, req.body));
}

export async function updateTrackingProviderConfig(req: Request, res: Response): Promise<void> {
  res.json(await smartLinkTrackingProfilesService.updateProvider(getWorkspaceTenantScope(req), req.params.providerConfigId, req.body));
}

export async function deleteTrackingProviderConfig(req: Request, res: Response): Promise<void> {
  res.json(await smartLinkTrackingProfilesService.deleteProvider(getWorkspaceTenantScope(req), req.params.providerConfigId));
}
