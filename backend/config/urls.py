"""URL configuration for the WhatsPoppin backend."""

from django.contrib import admin
from django.urls import path
from venues.views import VenueAddressCheck, VenueDetail, VenueList, VenueSubmissionStatus
from reports.views import ReportCreate, MyReports
from favorites.views import FavoriteList, FavoriteDetail
from users.account_views import (
    ChangePassword, ChangeUsername, DeleteAccount, EmailChangeResend, EmailChangeStart, EmailChangeVerify,
)
from users.views import AccountDetails, AccountRole, SignIn, SignOut
from users.recovery_views import RecoveryPassword, RecoveryResend, RecoveryStart, RecoveryVerify
from users.signup_views import Register, SignupResend, SignupStart, SignupVerify

signup_steps = [
    path("api/auth/signup/email/", SignupStart.as_view()),
    path("api/auth/signup/email/resend/", SignupResend.as_view()),
    path("api/auth/signup/email/verify/", SignupVerify.as_view()),
]

recovery_steps = [
    path("api/auth/recovery/email/", RecoveryStart.as_view()),
    path("api/auth/recovery/email/resend/", RecoveryResend.as_view()),
    path("api/auth/recovery/email/verify/", RecoveryVerify.as_view()),
    path("api/auth/recovery/password/", RecoveryPassword.as_view()),
]

account_changes = [
    path("api/auth/account/username/", ChangeUsername.as_view()),
    path("api/auth/account/password/", ChangePassword.as_view()),
    path("api/auth/account/email/", EmailChangeStart.as_view()),
    path("api/auth/account/email/resend/", EmailChangeResend.as_view()),
    path("api/auth/account/email/verify/", EmailChangeVerify.as_view()),
    path("api/auth/account/delete/", DeleteAccount.as_view()),
]

urlpatterns = signup_steps + recovery_steps + account_changes + [
    path("api/auth/register/", Register.as_view()),
    path("admin/", admin.site.urls),
    path("api/venues/", VenueList.as_view()),
    path("api/venues/check-address/", VenueAddressCheck.as_view()),
    path("api/venues/submissions/<uuid:key>/", VenueSubmissionStatus.as_view()),
    path("api/venues/<int:pk>/", VenueDetail.as_view()),
    path("api/reports/", ReportCreate.as_view()),
    path("api/reports/mine/", MyReports.as_view()),
    path("api/favorites/", FavoriteList.as_view()),
    path("api/favorites/<int:venue_id>/", FavoriteDetail.as_view()),
    path("api/auth/sign-in/", SignIn.as_view()),
    path("api/auth/role/", AccountRole.as_view()),
    path("api/auth/account/", AccountDetails.as_view()),
    path("api/auth/sign-out/", SignOut.as_view()),
]
