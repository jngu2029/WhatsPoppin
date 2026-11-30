from django.contrib import admin
from django.contrib.auth.admin import UserAdmin as DjangoUserAdmin
from django.core.exceptions import PermissionDenied
from django.utils import timezone

from .models import User, VerificationCode
from .verification import LOCKOUT


@admin.register(User)
class UserAdmin(DjangoUserAdmin):
    list_display = (
        "username",
        "email",
        "first_name",
        "last_name",
        "is_active",
        "is_staff",
        "is_superuser",
        "created_at",
    )

    search_fields = ("username", "email", "first_name", "last_name")
    list_filter = ("is_active", "is_staff")
    readonly_fields = ("created_at",)
    ordering = ("username",)

    fieldsets = DjangoUserAdmin.fieldsets + (
        ("Profile", {"fields": ("date_of_birth", "created_at")}),
    )
    add_fieldsets = (
        (
            None,
            {
                "classes": ("wide",),
                "fields": (
                    "username",
                    "email",
                    "usable_password",
                    "password1",
                    "password2",
                    "first_name",
                    "last_name",
                    "date_of_birth",
                ),
            },
        ),
    )


@admin.register(VerificationCode)
class VerificationCodeAdmin(admin.ModelAdmin):
    list_display = ("destination", "last_sent_at", "resends", "locked_until")
    list_display_links = None
    search_fields = ("=destination",)
    fields = list_display
    readonly_fields = fields
    actions = ("reset_resend_cooldown",)

    def get_queryset(self, request):
        return super().get_queryset(request).filter(channel=VerificationCode.EMAIL)

    def has_view_permission(self, request, obj=None):
        return request.user.is_superuser

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False

    @admin.action(permissions=["view"], description="Reset email resend cooldown")
    def reset_resend_cooldown(self, request, queryset):
        if not request.user.is_superuser:
            raise PermissionDenied
        count = queryset.filter(channel=VerificationCode.EMAIL).update(
            locked_until=None,
            resends=0,
            last_sent_at=timezone.now() - LOCKOUT,
        )
        self.message_user(request, f"Reset the resend cooldown for {count} email address(es).")
