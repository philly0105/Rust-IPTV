package com.philly.tsrustiptv.tv.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.lang.reflect.Modifier
import java.lang.reflect.ParameterizedType
import java.lang.reflect.Type
import java.lang.reflect.WildcardType

/**
 * compose-stability.conf tells the Compose compiler which models it may compare by value. It takes
 * the list at its word, so this holds each class on it to what the list promises.
 */
class StabilityListTest {
    private val listed = File("compose-stability.conf").readLines().map { it.trim() }.filter { it.isNotEmpty() && !it.startsWith("//") }

    private val plain = setOf<Class<*>>(
        String::class.java, Int::class.javaObjectType, Long::class.javaObjectType, Double::class.javaObjectType,
        Float::class.javaObjectType, Boolean::class.javaObjectType,
    )

    private fun fixed(type: Type): Boolean = when (type) {
        is Class<*> -> type.isPrimitive || type.isEnum || type in plain || type.name in listed
        is ParameterizedType -> type.rawType in setOf<Type>(List::class.java, Set::class.java, Map::class.java) && type.actualTypeArguments.all(::fixed)
        is WildcardType -> type.upperBounds.all(::fixed)
        else -> false
    }

    @Test fun nothingOfAListedClassCanChange() {
        assertTrue(listed.isNotEmpty())
        val loose = listed.flatMap { name ->
            Class.forName(name).declaredFields
                .filter { !Modifier.isStatic(it.modifiers) && !(Modifier.isFinal(it.modifiers) && fixed(it.genericType)) }
                .map { "$name.${it.name}" }
        }
        assertEquals(emptyList<String>(), loose)
    }

    /** Without its own `equals` a class is compared by identity, and listing it gains nothing. */
    @Test fun aListedClassIsComparedByValue() {
        for (name in listed) {
            val type = Class.forName(name)
            if (!type.isInterface) assertEquals(name, type, type.getMethod("equals", Any::class.java).declaringClass)
        }
    }
}
