import { CommonModule } from '@angular/common';
import { NgModule } from '@angular/core';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import { RouterModule, Routes } from '@angular/router';
import { SharedModule } from '../shared/shared.module';
import { DeferredPlotComponent } from '../shared/deferred-plot.component';
import { CertificateComponent } from '../components/certificate/certificate.component';
import { TutorialComponent } from '../components/tutorial/tutorial.component';
import { ReviewsComponent } from '../components/reviews/reviews.component';
import { QuestionsComponent } from '../components/questions/questions.component';

const routes: Routes = [
  { path: 'certificate', component: CertificateComponent },
  { path: 'tutorial', component: TutorialComponent },
  { path: 'reviews', component: ReviewsComponent },
  { path: 'questions', component: QuestionsComponent },
];

@NgModule({
  declarations: [
    CertificateComponent,
    TutorialComponent,
    ReviewsComponent,
    QuestionsComponent,
  ],
  imports: [
    CommonModule,
    FormsModule,
    ReactiveFormsModule,
    SharedModule,
    DeferredPlotComponent,
    RouterModule.forChild(routes),
  ],
})
export class ResourcesModule {}
