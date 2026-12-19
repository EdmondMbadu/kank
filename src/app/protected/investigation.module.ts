import { CommonModule } from '@angular/common';
import { NgModule } from '@angular/core';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import { RouterModule, Routes } from '@angular/router';
import { SharedModule } from '../shared/shared.module';
import { InvestigationComponent } from '../components/investigation/investigation.component';
import { InvestigationDocumentsComponent } from '../components/investigation-documents/investigation-documents.component';
import { WhatsappAdminComponent } from '../components/whatsapp-admin/whatsapp-admin.component';

const routes: Routes = [
  { path: 'investigation', component: InvestigationComponent },
  { path: 'whatsapp-admin', component: WhatsappAdminComponent },
];

@NgModule({
  declarations: [
    InvestigationComponent,
    InvestigationDocumentsComponent,
    WhatsappAdminComponent,
  ],
  imports: [
    CommonModule,
    FormsModule,
    ReactiveFormsModule,
    SharedModule,
    RouterModule.forChild(routes),
  ],
})
export class InvestigationModule {}
