#!/usr/bin/env python3
"""Create one synthetic ACTIVE USER principal and the grants the creation form needs.

Idempotent: existing rows are reused. This is a local harness only; never point it
at a shared or company database.
"""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '_shim'))

from sqlalchemy import select

from app.core.db import SessionLocal
from app.models.core import Project, SoftwareProduct, Release
from app.models.security import ProjectMembership, SecurityPrincipal, SoftwareMembership

ISSUER = os.environ.get('HARNESS_ISSUER', 'https://127.0.0.1:9443')
SUBJECT = os.environ.get('HARNESS_SUBJECT', 'user-local-1')
EMAIL = os.environ.get('HARNESS_EMAIL', 'local.user@example.invalid')

with SessionLocal.begin() as db:
    principal = db.scalar(select(SecurityPrincipal).where(
        SecurityPrincipal.issuer == ISSUER, SecurityPrincipal.subject == SUBJECT))
    if principal is None:
        principal = SecurityPrincipal(issuer=ISSUER, subject=SUBJECT, principal_type='USER',
                                      display_name='Local Harness User', email=EMAIL, status='ACTIVE')
        db.add(principal)
        db.flush()
        print('created principal', principal.id)
    else:
        principal.status = 'ACTIVE'
        print('reused principal', principal.id)

    projects = list(db.scalars(select(Project).where(Project.status == 'ACTIVE')))
    for project in projects:
        exists = db.scalar(select(ProjectMembership).where(
            ProjectMembership.principal_id == principal.id,
            ProjectMembership.project_id == project.id,
            ProjectMembership.role == 'CONTRIBUTOR'))
        if exists is None:
            db.add(ProjectMembership(principal_id=principal.id, project_id=project.id,
                                     role='CONTRIBUTOR', status='ACTIVE'))
            print('granted CONTRIBUTOR on', project.project_code)

    software = list(db.scalars(select(SoftwareProduct).where(SoftwareProduct.status == 'ACTIVE')))
    for product in software:
        exists = db.scalar(select(SoftwareMembership).where(
            SoftwareMembership.principal_id == principal.id,
            SoftwareMembership.software_id == product.id,
            SoftwareMembership.role == 'SOFTWARE_MAINTAINER'))
        if exists is None:
            db.add(SoftwareMembership(principal_id=principal.id, software_id=product.id,
                                      role='SOFTWARE_MAINTAINER', status='ACTIVE'))
            print('granted SOFTWARE_MAINTAINER on', product.code)

print('principal:', principal.id)
print('issuer   :', ISSUER)
print('subject  :', SUBJECT)
for release in list(db.scalars(select(Release).where(Release.release_type == 'STANDARD'))):
    print('standard release:', release.id, release.version, release.status)
